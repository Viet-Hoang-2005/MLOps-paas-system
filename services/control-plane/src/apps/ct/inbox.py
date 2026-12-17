"""Live CT Labeling Inbox and bulk CSV/JSON feedback ingestion by prediction_id."""

import csv
import io
from uuid import UUID

from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.ct.labeling import submit_feedback
from apps.ct.models import LabelRequest, LabelRequestItem
from common.api.exceptions import Conflict

MAX_FEEDBACK_CSV_BYTES = 10 * 1024 * 1024
MAX_FEEDBACK_ROWS = 50_000
VALID_PURPOSES = {choice for choice, _ in LabelRequest.PURPOSES}


def _live_items(project):
    return (
        LabelRequestItem.objects.select_related("request__window", "window_sample__prediction")
        .filter(request__window__project=project, request__window__replay_sessions__isnull=True)
    )


def _serialize_item(item):
    prediction = item.window_sample.prediction
    feedback = getattr(item, "feedback", None)
    return {
        "item_id": str(item.public_id),
        "request_id": str(item.request.public_id),
        "window_id": str(item.request.window.public_id),
        "prediction_id": str(prediction.public_id),
        "purpose": item.request.purpose,
        "status": "expired" if (item.status == "released" or item.request.status == "expired") else item.status,
        "predicted_at": prediction.created_at.isoformat(),
        "expires_at": item.request.expires_at.isoformat() if item.request.expires_at else None,
        "class_mapping": prediction.class_mapping,
        "true_label": feedback.true_label if feedback else None,
        "revealed_at": feedback.revealed_at.isoformat() if feedback else None,
    }


def list_inbox(project, *, status="reserved", purpose="all", page=1, page_size=50):
    base = _live_items(project).select_related("feedback")
    counts = {
        "pending": base.filter(status="reserved", request__status="pending").count(),
        "revealed": base.filter(status="revealed").count(),
        "expired": base.filter(Q(status="released") | Q(request__status="expired")).count(),
    }
    rows = base
    if status == "reserved":
        rows = rows.filter(status="reserved", request__status="pending")
    elif status == "revealed":
        rows = rows.filter(status="revealed")
    elif status == "expired":
        rows = rows.filter(Q(status="released") | Q(request__status="expired"))
    if purpose in VALID_PURPOSES:
        rows = rows.filter(request__purpose=purpose)
    rows = rows.order_by("request__expires_at", "-pk")
    total = rows.count()
    offset = (page - 1) * page_size
    return {
        "counts": counts,
        "count": total,
        "page": page,
        "page_size": page_size,
        "results": [_serialize_item(item) for item in rows[offset : offset + page_size]],
    }


def export_inbox_csv(project):
    now = timezone.now()
    rows = (
        _live_items(project)
        .filter(status="reserved", request__status="pending", request__expires_at__gt=now)
        .order_by("request__expires_at", "pk")
    )
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(["prediction_id", "purpose", "window_id", "predicted_at", "expires_at", "label"])
    for item in rows:
        pred = item.window_sample.prediction
        writer.writerow([
            str(pred.public_id),
            item.request.purpose,
            str(item.request.window.public_id),
            pred.created_at.isoformat(),
            item.request.expires_at.isoformat() if item.request.expires_at else "",
            "",
        ])
    return stream.getvalue()


def parse_csv_rows(raw_bytes):
    if len(raw_bytes) > MAX_FEEDBACK_CSV_BYTES:
        raise ValidationError({"file": "Feedback CSV exceeds the 10 MiB size limit."})
    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValidationError({"file": "Feedback CSV must be UTF-8 encoded."}) from exc
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or "prediction_id" not in reader.fieldnames or "label" not in reader.fieldnames:
        raise ValidationError({"file": "CSV must include 'prediction_id' and 'label' columns."})
    rows = []
    for index, row in enumerate(reader, start=2):
        if len(rows) >= MAX_FEEDBACK_ROWS:
            raise ValidationError({"file": f"Feedback CSV exceeds the {MAX_FEEDBACK_ROWS} row limit."})
        rows.append((index, (row.get("prediction_id") or "").strip(), (row.get("label") or "").strip()))
    return rows


def _normalize_label(raw_label, class_mapping):
    if raw_label in class_mapping:
        return raw_label
    reverse = {str(name): key for key, name in class_mapping.items()}
    return reverse.get(raw_label)


def upload_feedback(project, rows, *, batch_key):
    now = timezone.now()
    parsed = []
    valid_uuids = set()
    for row_num, raw_pid, raw_label in rows:
        try:
            pid = UUID(raw_pid)
        except ValueError:
            parsed.append((row_num, raw_pid, raw_label, None))
            continue
        valid_uuids.add(pid)
        parsed.append((row_num, raw_pid, raw_label, pid))

    by_prediction = {}
    if valid_uuids:
        for item in _live_items(project).filter(window_sample__prediction__public_id__in=valid_uuids).order_by("-pk"):
            pid = item.window_sample.prediction.public_id
            by_prediction.setdefault(pid, item)

    summary = {"total_rows": len(parsed), "accepted": 0, "duplicate": 0, "late": 0, "not_found": 0, "invalid": 0}
    errors = []
    seen = set()

    def record_error(row_num, raw_pid, code, message):
        if len(errors) < 200:
            errors.append({"row": row_num, "prediction_id": raw_pid, "code": code, "message": message})

    for row_num, raw_pid, raw_label, pid in parsed:
        if pid is None or not raw_label:
            summary["invalid"] += 1
            record_error(row_num, raw_pid, "invalid", "Row must have a valid prediction_id UUID and non-empty label.")
            continue
        if pid in seen:
            summary["duplicate"] += 1
            record_error(row_num, raw_pid, "duplicate", "Duplicate prediction_id in upload batch.")
            continue
        seen.add(pid)
        item = by_prediction.get(pid)
        if item is None:
            summary["not_found"] += 1
            record_error(row_num, raw_pid, "not_found", "Prediction ID does not match a live label request for this project.")
            continue
        if item.status == "revealed":
            summary["duplicate"] += 1
            record_error(row_num, raw_pid, "duplicate", "This prediction already has revealed feedback.")
            continue
        req = item.request
        if req.status != "pending" or item.status != "reserved" or not req.expires_at or now >= req.expires_at:
            summary["late"] += 1
            record_error(row_num, raw_pid, "late", "Label arrived after the request deadline or cancellation.")
            continue
        normalized = _normalize_label(raw_label, item.window_sample.prediction.class_mapping)
        if normalized is None:
            summary["invalid"] += 1
            record_error(row_num, raw_pid, "invalid", f"Label '{raw_label}' does not match this model's binary class mapping.")
            continue
        try:
            submit_feedback(req, item.public_id, normalized, key=f"inbox:{batch_key}:{item.public_id}")
        except Conflict as exc:
            summary["late"] += 1
            record_error(row_num, raw_pid, "late", str(exc))
            continue
        except ValidationError as exc:
            summary["invalid"] += 1
            record_error(row_num, raw_pid, "invalid", str(exc))
            continue
        summary["accepted"] += 1

    return {**summary, "errors": errors}
