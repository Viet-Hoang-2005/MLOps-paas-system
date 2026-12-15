"""Read access to immutable Project datasets for configuration and Replay."""

from dataclasses import dataclass, field

from django.core.exceptions import ValidationError
from rest_framework.exceptions import NotFound

from apps.catalog.datasets import service
from apps.catalog.datasets.validation import Result, iter_csv
from apps.catalog.models import Dataset


@dataclass(frozen=True)
class SnapshotInfo:
    snapshot_id: str
    digest: str
    features: list[str]
    label_classes: list
    split_counts: dict[str, int]
    purposes_digests: dict[str, str]
    _dataset: Dataset | None = field(default=None, kw_only=True, repr=False, compare=False)


def get_snapshot(project, snapshot_id):
    try:
        dataset = Dataset.objects.select_related("project__owner", "labels").filter(
            public_id=snapshot_id, project_id=project.pk, project__owner_id=project.owner_id,
            project__is_active=True, state="ready",
        ).first()
    except ValidationError:
        dataset = None
    if not dataset or not service.enabled(dataset.project.owner):
        raise NotFound("Ready dataset was not found.")
    columns = dataset.document["columns"]
    return SnapshotInfo(
        str(dataset.public_id), dataset.snapshot_digest, columns["features"]["order"],
        [columns["label"]["negative"], columns["label"]["positive"]],
        {key: item["rows"] for key, item in dataset.sets.items()},
        {key: item["sha256"] for key, item in dataset.sets.items()},
        _dataset=dataset,
    )


def iter_rows(snapshot, purpose, *, with_clock=False):
    for item, label in iter_purposes(snapshot, {purpose}):
        yield item if with_clock else (item["sample_id"], item["features"], label)


def iter_purposes(snapshot, purposes):
    if snapshot._dataset is None or not purposes <= snapshot.split_counts.keys():
        raise NotFound("Snapshot purpose was not found.")
    dataset = snapshot._dataset
    result = Result()
    with service.open_inputs(service.S3Storage(), dataset) as (features, labels):
        rows = iter_csv(features, dataset.document, dataset.input_schema, labels, result=result)
        for item, label in rows:
            if item["purpose"] in purposes:
                yield item, label
    if result.errors or any(result.sets[purpose]["sha256"] != snapshot.purposes_digests[purpose] for purpose in purposes):
        raise ValueError("The dataset no longer matches its validated snapshot.")
