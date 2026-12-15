"""Atomic reservations, feedback and release against a single episode budget."""

import hashlib
import secrets

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied

from apps.catalog.models import ModelProject
from apps.ct.models import CTCommandReceipt, Feedback, LabelBudget, LabelLedgerEntry, LabelRequest, LabelRequestItem
from common.api.exceptions import Conflict
from ct_statistics import canonical_json


def digest(value):
    return hashlib.sha256(canonical_json(value)).hexdigest()


def enqueue(project_id, kind, aggregate_id, available_at=None):
    from apps.ct.models import CTOutboxEvent

    return CTOutboxEvent.objects.get_or_create(
        idempotency_key=f"{kind}:{aggregate_id}",
        defaults={
            "project_id": project_id,
            "kind": kind,
            "aggregate_id": aggregate_id,
            "available_at": available_at or timezone.now(),
        },
    )[0]


def receipt(project_id, scope, key, payload, apply):
    checksum = digest(payload)
    old = CTCommandReceipt.objects.filter(project_id=project_id, scope=scope, key=key).first()
    if old:
        if old.checksum != checksum:
            raise Conflict("Idempotency-Key was already used with a different payload.")
        return old.result
    result = apply()
    CTCommandReceipt.objects.create(project_id=project_id, scope=scope, key=key, checksum=checksum, result=result)
    return result


def project_lock(project_id):
    # NO KEY: prediction inserts hold FK KEY SHARE locks on this row; FOR UPDATE would queue behind them.
    return ModelProject.objects.select_for_update(no_key=True).get(pk=project_id)


def request_result(request):
    return {
        "id": str(request.public_id),
        "window_id": str(request.window.public_id),
        "purpose": request.purpose,
        "round": request.request_round,
        "status": request.status,
        "expires_at": request.expires_at.isoformat() if request.expires_at else None,
        "items": [
            {
                "id": str(item.public_id),
                "prediction_id": str(item.window_sample.prediction.public_id),
                "sample_key": item.window_sample.sample_key,
                "status": item.status,
            }
            for item in request.items.select_related("window_sample__prediction").order_by("window_sample__randomized_rank")
        ],
    }


def ledger(budget, request, kind, units, item=None):
    key = f"{kind}:{item.public_id if item else request.public_id}"
    if units:
        LabelLedgerEntry.objects.create(
            budget=budget, request=request, item=item, purpose=request.purpose,
            entry_type=kind, units=units, idempotency_key=key,
        )


def change_usage(budget, purpose, held, used=0):
    held_field, used_field = f"{purpose}_held", f"{purpose}_used"
    setattr(budget, held_field, getattr(budget, held_field) + held)
    setattr(budget, used_field, getattr(budget, used_field) + used)
    budget.save(update_fields=[held_field, used_field, "updated_at"])


@transaction.atomic
def reserve(window, data, key):
    project = project_lock(window.project_id)
    window.refresh_from_db()
    purpose, count = data["purpose"], data["count"]

    def apply():
        if (
            project.deletion_state != "active" or not window.budget_id
            or window.status != "sealed" or window.evidence_issue
            or window.replay_sessions.filter(scenario_input__isnull=False, state="stopping").exists()
        ):
            raise Conflict("This evidence window cannot accept label requests.")
        budget = LabelBudget.objects.select_for_update().get(pk=window.budget_id, project=project)
        now = timezone.now()
        expires = min(data["expires_at"], budget.deadline_at) if budget.deadline_at else data["expires_at"]
        if budget.status != "open" or expires <= now:
            raise Conflict("The episode or request deadline has passed.")
        if window.label_requests.filter(purpose=purpose, request_round=data["round"]).exists():
            raise Conflict("This label round already exists.")
        purpose_usage = getattr(budget, f"{purpose}_held") + getattr(budget, f"{purpose}_used")
        total_usage = sum(getattr(budget, f"{p}_{state}") for p, _ in LabelRequest.PURPOSES for state in ("held", "used"))
        if purpose_usage + count > getattr(budget, f"{purpose}_quota") or total_usage + count > budget.total_quota:
            raise Conflict("Insufficient label quota.")
        samples = list(window.samples.filter(pool=purpose, label_request_item__isnull=True).order_by("randomized_rank")[:count])
        if len(samples) != count:
            raise Conflict("Insufficient unrequested samples in the requested pool.")
        request = LabelRequest.objects.create(
            window=window, budget=budget, purpose=purpose, seed=budget.seed, request_round=data["round"],
            requested_count=count, expires_at=expires, idempotency_key=f"{window.public_id}:{key}",
        )
        LabelRequestItem.objects.bulk_create([LabelRequestItem(request=request, window_sample=row) for row in samples])
        change_usage(budget, purpose, count)
        ledger(budget, request, "reserve", count)
        enqueue(project.pk, "expire-labels", request.public_id, expires)
        return request_result(request)

    return receipt(project.pk, f"reserve:{window.public_id}", key, {**data, "expires_at": data["expires_at"].isoformat()}, apply)


def verify_evaluator(request, token, now):
    if (
        not token or len(token) > 100 or not request.evaluator_token_hash
        or not request.expires_at or now >= request.expires_at
        or not secrets.compare_digest(request.evaluator_token_hash, hashlib.sha256(token.encode()).hexdigest())
    ):
        raise PermissionDenied("Invalid or expired evaluator token.")


@transaction.atomic
def issue_evaluator_token(request):
    project = project_lock(request.window.project_id)
    request.refresh_from_db()
    if (
        project.deletion_state != "active" or request.status != "pending"
        or not request.expires_at or timezone.now() >= request.expires_at
    ):
        raise Conflict("The request is no longer accepting tokens.")
    token = secrets.token_urlsafe(32)
    request.evaluator_token_hash = hashlib.sha256(token.encode()).hexdigest()
    request.save(update_fields=["evaluator_token_hash"])
    return token


@transaction.atomic
def submit_feedback(request, item_id, label, key, *, evaluator_token=None):
    project = project_lock(request.window.project_id)
    budget = LabelBudget.objects.select_for_update().get(pk=request.budget_id)
    request.refresh_from_db()
    now = timezone.now()
    source = "human"
    if evaluator_token is not None:
        verify_evaluator(request, evaluator_token, now)
        source = "evaluator"

    def apply():
        item = request.items.select_related("window_sample__prediction").filter(public_id=item_id).first()
        if item is None:
            raise NotFound("The sample does not belong to this request.")
        sample = item.window_sample
        if (
            project.deletion_state != "active" or request.status != "pending"
            or not request.expires_at or now >= request.expires_at
            or item.status != "reserved" or sample.pool != request.purpose
        ):
            raise Conflict("This sample is no longer reserved for feedback.")
        if label not in sample.prediction.class_mapping:
            from rest_framework.exceptions import ValidationError

            raise ValidationError({"label": "Use a class key from the prediction contract."})
        checksum = digest({"item": str(item_id), "label": label})
        feedback = Feedback.objects.create(
            prediction=sample.prediction, request_item=item, true_label=label, source=source,
            checksum=checksum, revealed_at=now,
        )
        item.status = "revealed"
        item.save(update_fields=["status", "updated_at"])
        change_usage(budget, request.purpose, -1, 1)
        ledger(budget, request, "commit", 1, item)
        if not request.items.filter(status="reserved").exists():
            request.status = "fulfilled"
            request.completed_at = now
            request.save(update_fields=["status", "completed_at"])
        return {"id": str(feedback.public_id), "item_id": str(item_id), "status": "revealed"}

    return receipt(project.pk, f"feedback:{request.public_id}", key, {"item_id": str(item_id), "label": label}, apply)


@transaction.atomic
def release(request, *, key=None):
    project = project_lock(request.window.project_id)
    budget = LabelBudget.objects.select_for_update().get(pk=request.budget_id)
    request.refresh_from_db()

    def apply():
        now = timezone.now()
        if request.status == "pending" and (key is not None or (request.expires_at and now >= request.expires_at)):
            count = request.items.filter(status="reserved").update(status="released", updated_at=now)
            change_usage(budget, request.purpose, -count)
            ledger(budget, request, "release", count)
            request.status = "expired" if request.expires_at and now >= request.expires_at else "cancelled"
            request.completed_at = now
            request.save(update_fields=["status", "completed_at"])
        return request_result(request)

    return receipt(project.pk, f"cancel:{request.public_id}", key, {}, apply) if key is not None else apply()


def labels_for_window(window, purpose):
    return Feedback.objects.filter(
        request_item__request__window=window, request_item__request__purpose=purpose,
        request_item__window_sample__pool=purpose, request_item__status="revealed",
    ).order_by("request_item__window_sample__randomized_rank")


def verification_labels(window):
    return labels_for_window(window, "verify")


def training_labels(window):
    return labels_for_window(window, "train")


def gate_labels(window):
    return labels_for_window(window, "gate")
