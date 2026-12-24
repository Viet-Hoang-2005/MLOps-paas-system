"""Platform administration service: Plans/Quotas, Permissions, Retention, Audit Log."""

from datetime import timedelta

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone

from apps.catalog.models import Dataset
from apps.ctconfig.revisions import RevisionError

from .models import (
    MATRIX_TERMINAL,
    REPLAY_TERMINAL,
    AdminAuditLog,
    PlatformRetentionPolicy,
    ReplayMatrix,
    ReplayPlan,
    ReplayPlanAssignment,
    ReplaySession,
)

SELF_SERVICE_GROUP = "self-service"

MANAGED_DIRECT_PERMS = {
    "auto_cutover": ("ct", "auto_cutover"),
    "control_replay": ("experiments", "control_replay"),
    "view_benchmarks": ("experiments", "view_benchmarkreport"),
    "view_resilience": ("experiments", "view_resiliencerun"),
    "run_resilience": ("experiments", "run_resilience"),
}


def record_audit(actor, action, target_type, target_id, summary, details=None):
    return AdminAuditLog.objects.create(
        actor=actor if getattr(actor, "pk", None) else None,
        actor_email=getattr(actor, "email", "") or "system",
        action=action[:64],
        target_type=target_type[:48],
        target_id=str(target_id)[:128],
        summary=summary[:256],
        details=details or {},
    )


def render_plan(plan):
    assigned = getattr(plan, "assigned_accounts", None)
    if assigned is None:
        assigned = plan.replayplanassignment_set.count()
    return {
        "id": plan.pk,
        "name": plan.name,
        "replay_enabled": plan.replay_enabled,
        "live_ct_enabled": plan.live_ct_enabled,
        "candidate_enabled": plan.candidate_enabled,
        "max_windows": plan.max_windows,
        "max_predictions": plan.max_predictions,
        "max_candidate_vcpu_seconds": plan.max_candidate_vcpu_seconds,
        "max_matrix_cells": plan.max_matrix_cells,
        "assigned_accounts": assigned,
    }


def list_plans():
    qs = ReplayPlan.objects.annotate(assigned_accounts=Count("replayplanassignment")).order_by("name")
    return [render_plan(plan) for plan in qs]


@transaction.atomic
def create_plan(actor, data):
    if ReplayPlan.objects.filter(name=data["name"]).exists():
        raise RevisionError("validation_failed", "A plan with this name already exists.", 400)
    plan = ReplayPlan.objects.create(
        name=data["name"],
        replay_enabled=data.get("replay_enabled", True),
        live_ct_enabled=data.get("live_ct_enabled", True),
        candidate_enabled=data.get("candidate_enabled", data.get("replay_enabled", True)),
        max_windows=data.get("max_windows"),
        max_predictions=data.get("max_predictions"),
        max_candidate_vcpu_seconds=data.get("max_candidate_vcpu_seconds"),
        max_matrix_cells=data.get("max_matrix_cells"),
    )
    rendered = render_plan(plan)
    record_audit(actor, "plan.create", "ReplayPlan", plan.pk, f"Created plan '{plan.name}'", {"after": rendered})
    return rendered


@transaction.atomic
def update_plan(actor, plan_id, data):
    plan = get_object_or_404(ReplayPlan.objects.select_for_update(), pk=plan_id)
    before = render_plan(plan)
    for field in ("live_ct_enabled", "candidate_enabled", "replay_enabled", "max_windows", "max_predictions", "max_candidate_vcpu_seconds", "max_matrix_cells"):
        if field in data:
            setattr(plan, field, data[field])
    plan.save()
    after = render_plan(plan)
    record_audit(
        actor,
        "plan.update",
        "ReplayPlan",
        plan.pk,
        f"Updated plan '{plan.name}'",
        {"before": before, "after": after},
    )
    return after


def _account_permissions(user):
    perms = {
        "self_service": user.groups.filter(name=SELF_SERVICE_GROUP).exists(),
    }
    for key, (app_label, codename) in MANAGED_DIRECT_PERMS.items():
        perms[key] = user.has_perm(f"{app_label}.{codename}")
    return perms


def render_account(user):
    assignment = getattr(user, "replayplanassignment", None)
    return {
        "id": str(user.public_id),
        "email": user.email,
        "full_name": user.full_name,
        "is_active": user.is_active,
        "is_staff": user.is_staff,
        "plan_id": assignment.plan_id if assignment else None,
        "plan_name": assignment.plan.name if assignment else "self-service",
        "permissions": _account_permissions(user),
        "project_count": getattr(user, "project_count", 0),
        "date_joined": user.date_joined.isoformat(),
    }


def list_accounts(query=None):
    User = get_user_model()
    qs = (
        User.objects.select_related("replayplanassignment__plan")
        .prefetch_related("groups", "user_permissions")
        .annotate(project_count=Count("model_projects", filter=Q(model_projects__is_active=True)))
        .order_by("-date_joined", "pk")
    )
    if query:
        qs = qs.filter(Q(email__icontains=query) | Q(full_name__icontains=query))
    return [render_account(user) for user in qs[:100]]


@transaction.atomic
def assign_plan(actor, account_id, plan_id):
    User = get_user_model()
    account = get_object_or_404(User, public_id=account_id)
    prev = ReplayPlanAssignment.objects.filter(account=account).select_related("plan").first()
    prev_name = prev.plan.name if prev else None
    if plan_id is None:
        if prev:
            prev.delete()
        new_name = "self-service (default)"
    else:
        plan = get_object_or_404(ReplayPlan, pk=plan_id)
        ReplayPlanAssignment.objects.update_or_create(account=account, defaults={"plan": plan})
        new_name = plan.name
    account = User.objects.select_related("replayplanassignment__plan").get(pk=account.pk)
    record_audit(
        actor,
        "plan.assign",
        "Account",
        account.public_id,
        f"Assigned plan '{new_name}' to {account.email}",
        {"previous_plan": prev_name, "new_plan": new_name},
    )
    return render_account(account)


@transaction.atomic
def update_account_permissions(actor, account_id, permissions_map):
    User = get_user_model()
    account = get_object_or_404(User, public_id=account_id)
    before = _account_permissions(account)
    changes = {}

    if "self_service" in permissions_map:
        group, _ = Group.objects.get_or_create(name=SELF_SERVICE_GROUP)
        want = bool(permissions_map["self_service"])
        if want:
            account.groups.add(group)
        else:
            account.groups.remove(group)
        changes["self_service"] = want

    for key, (app_label, codename) in MANAGED_DIRECT_PERMS.items():
        if key not in permissions_map:
            continue
        perm = Permission.objects.filter(content_type__app_label=app_label, codename=codename).first()
        if not perm:
            continue
        want = bool(permissions_map[key])
        if want:
            account.user_permissions.add(perm)
        else:
            account.user_permissions.remove(perm)
        changes[key] = want

    # Reload to clear Django's per-instance permission cache.
    account = User.objects.select_related("replayplanassignment__plan").get(pk=account.pk)
    after = _account_permissions(account)
    record_audit(
        actor,
        "user.permissions.update",
        "Account",
        account.public_id,
        f"Updated permissions for {account.email}",
        {"before": before, "after": after, "requested": changes},
    )
    return render_account(account)


def get_retention_policy():
    policy, _ = PlatformRetentionPolicy.objects.get_or_create(key="default")
    return policy


def render_retention_policy(policy):
    return {
        "replay_session_retention_days": policy.replay_session_retention_days,
        "matrix_retention_days": policy.matrix_retention_days,
        "abandoned_upload_retention_hours": policy.abandoned_upload_retention_hours,
        "audit_log_retention_days": policy.audit_log_retention_days,
        "last_cleanup_at": policy.last_cleanup_at.isoformat() if policy.last_cleanup_at else None,
        "last_cleanup_summary": policy.last_cleanup_summary or {},
        "updated_at": policy.updated_at.isoformat(),
    }


@transaction.atomic
def update_retention_policy(actor, data):
    policy = get_retention_policy()
    before = render_retention_policy(policy)
    for field in (
        "replay_session_retention_days",
        "matrix_retention_days",
        "abandoned_upload_retention_hours",
        "audit_log_retention_days",
    ):
        if field in data:
            setattr(policy, field, data[field])
    policy.updated_by = actor
    policy.save()
    after = render_retention_policy(policy)
    record_audit(
        actor,
        "retention.update",
        "PlatformRetentionPolicy",
        policy.key,
        "Updated platform retention policy",
        {"before": before, "after": after},
    )
    return after


@transaction.atomic
def run_retention_cleanup(actor, *, dry_run=True):
    policy = get_retention_policy()
    now = timezone.now()
    session_cutoff = now - timedelta(days=policy.replay_session_retention_days)
    matrix_cutoff = now - timedelta(days=policy.matrix_retention_days)
    upload_cutoff = now - timedelta(hours=policy.abandoned_upload_retention_hours)
    audit_cutoff = now - timedelta(days=policy.audit_log_retention_days)

    active_matrix_session_ids = ReplaySession.objects.filter(
        matrix_cells__matrix__state__in=("ready", "running", "pausing", "paused", "stopping")
    ).values_list("pk", flat=True)

    expired_sessions = ReplaySession.objects.filter(
        state__in=REPLAY_TERMINAL,
        checked_at__lt=session_cutoff,
    ).exclude(pk__in=active_matrix_session_ids)

    expired_matrices = ReplayMatrix.objects.filter(
        state__in=MATRIX_TERMINAL,
        updated_at__lt=matrix_cutoff,
    )

    abandoned_uploads = Dataset.objects.filter(
        state="uploading",
        updated_at__lt=upload_cutoff,
    )

    expired_audits = AdminAuditLog.objects.filter(created_at__lt=audit_cutoff)

    counts = {
        "replay_sessions": expired_sessions.count(),
        "replay_matrices": expired_matrices.count(),
        "abandoned_uploads": abandoned_uploads.count(),
        "audit_logs": expired_audits.count(),
    }

    if not dry_run:
        expired_matrices.delete()
        expired_sessions.delete()
        abandoned_uploads.delete()
        expired_audits.delete()
        policy.last_cleanup_at = now
        policy.last_cleanup_summary = counts
        policy.save(update_fields=["last_cleanup_at", "last_cleanup_summary", "updated_at"])
        record_audit(
            actor,
            "retention.cleanup",
            "PlatformRetentionPolicy",
            policy.key,
            f"Executed retention cleanup ({sum(counts.values())} records removed)",
            {"deleted": counts},
        )

    return {
        "dry_run": dry_run,
        "counts": counts,
        "cutoffs": {
            "replay_sessions": session_cutoff.isoformat(),
            "replay_matrices": matrix_cutoff.isoformat(),
            "abandoned_uploads": upload_cutoff.isoformat(),
            "audit_logs": audit_cutoff.isoformat(),
        },
        "policy": render_retention_policy(policy),
    }


def list_audit_logs(*, action=None, target_type=None, actor=None, page=1, page_size=25):
    qs = AdminAuditLog.objects.all()
    if action:
        qs = qs.filter(action=action)
    if target_type:
        qs = qs.filter(target_type=target_type)
    if actor:
        qs = qs.filter(actor_email__icontains=actor)
    total = qs.count()
    page = max(1, int(page))
    page_size = min(100, max(1, int(page_size)))
    offset = (page - 1) * page_size
    items = [
        {
            "id": str(row.public_id),
            "actor_email": row.actor_email,
            "action": row.action,
            "target_type": row.target_type,
            "target_id": row.target_id,
            "summary": row.summary,
            "details": row.details,
            "created_at": row.created_at.isoformat(),
        }
        for row in qs[offset : offset + page_size]
    ]
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": max(1, (total + page_size - 1) // page_size),
    }
