"""Copy verified RQ1 snapshot members into the selected owner's private Project."""

import hashlib
import json
import re
from pathlib import Path
from uuid import UUID, uuid5

from botocore.exceptions import BotoCoreError, ClientError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.catalog.datasets import service, tasks
from apps.catalog.models import ModelProject
from common.contracts.validator import validate
from ct_statistics import canonical_json


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verified_files(bundle):
    manifest_path = bundle / "manifest.json"
    if bundle.is_symlink() or manifest_path.is_symlink():
        raise ValueError("Use a sealed snapshot directory and regular manifest.")
    raw = manifest_path.read_bytes()
    manifest = json.loads(raw)
    if (manifest.get("version") != 1 or canonical_json(manifest) != raw
        or hashlib.sha256(raw).hexdigest() != bundle.name):
        raise ValueError("Manifest does not match the snapshot ID or format.")
    files = manifest["files"]
    if not files or {p.name for p in bundle.iterdir()} != {"manifest.json", *files}:
        raise ValueError("Snapshot files differ from manifest.")
    for name, entry in files.items():
        path = bundle / name
        if not re.fullmatch(r"(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}", name) or path.is_symlink() or not path.is_file():
            raise ValueError("Snapshot member must be a regular file with a flat name up to 64 characters.")
        if digest(path) != entry["sha256"]:
            raise ValueError(f"Snapshot checksum mismatch for {name}.")
    return files


def checked_mappings(path, files, snapshot_id):
    mappings = json.loads(path.read_bytes()) if path else {}
    for name, binding in mappings.items():
        labels = binding.get("labels_file")
        if name not in files or not name.endswith(".csv") or (
            labels is not None and (labels not in files or not labels.endswith(".csv") or labels in mappings)
        ):
            raise ValueError("Mapping and optional separate labels must point to distinct snapshot CSVs.")
        document = {**binding["document"], "source": {"type": "sealed_snapshot", "snapshot_id": snapshot_id}}
        result = validate(document, kind="dataset")
        if not result.valid:
            raise ValueError(f"Invalid mapping for {name} at {result.errors[0].path}.")
        binding["document"] = document
    return mappings


@transaction.atomic
def import_files(bundle, files, mappings, owner, project_id, version_id):
    project = ModelProject.objects.select_for_update(no_key=True).filter(
        public_id=project_id, owner__public_id=owner, is_active=True, access_mode="private",
    ).first()
    if not project or not service.enabled(project.owner):
        raise ValueError("Choose an active, entitled owner and their private Project.")
    if not project.versions.filter(public_id=version_id, deletion_requested=False).exists():
        raise ValueError("Choose an available Version belonging to the Project.")
    storage = service.S3Storage()
    datasets = {}
    # Label members are copied before mapped feature files can bind them.
    for name in sorted(files, key=mappings.__contains__):
        path = bundle / name
        public_id = uuid5(project.public_id, f"sealed_snapshot/{bundle.name}/{name}")
        checksum = files[name]["sha256"]
        binding = mappings.get(name, {})
        document = binding.get("document", {})
        labels = datasets.get(binding.get("labels_file"))
        if dataset := project.datasets.filter(public_id=public_id).first():
            if dataset.version_id != version_id or dataset.document != document or dataset.labels_id != getattr(labels, "pk", None):
                raise ValueError(f"Snapshot member {name} is already imported with different bindings.")
        else:
            size = path.stat().st_size
            if not 1 <= size <= 536870912:
                raise ValueError(f"Snapshot member {name} exceeds the L1 file size limits.")
            if document and size > document["limits"]["max_bytes"]:
                raise ValueError(f"Snapshot member {name} exceeds its mapping byte limit.")
            service.reserve(project.owner, size)
            dataset = project.datasets.create(
                public_id=public_id, version_id=version_id, state="validating" if document else "imported",
                file_name=name, size_bytes=size, sha256=checksum, verified=True,
                document=document, labels=labels,
                provenance={"type": "sealed_snapshot", "source_path": name, "snapshot_id": bundle.name,
                            "sha256": checksum},
            )
            target = service.uri(storage, dataset)
            with path.open("rb") as stream:
                storage.upload_fileobj(
                    stream, service.prefix(dataset) + "input.csv",
                    content_type="text/csv" if name.endswith(".csv") else "application/octet-stream",
                    checksum=checksum, size_bytes=size, create_only=True,
                )
            if storage.compute_sha256(target) != checksum:
                storage.delete(target)
                raise ValueError(f"Stored snapshot checksum mismatch for {name}.")
        datasets[name] = dataset
    return list(datasets.values())


class Command(BaseCommand):
    help = "Import each sealed RQ1 snapshot member as an immutable private dataset."

    def add_arguments(self, parser):
        parser.add_argument("bundle", type=Path)
        parser.add_argument("--owner", type=UUID, required=True)
        parser.add_argument("--project", type=UUID, required=True)
        parser.add_argument("--version-id", type=UUID, required=True)
        parser.add_argument("--mappings", type=Path)

    def handle(self, bundle, owner, project, version_id, mappings, **options):
        try:
            bundle = Path(bundle)
            files = verified_files(bundle)
            documents = checked_mappings(Path(mappings) if mappings else None, files, bundle.name)
            datasets = import_files(bundle, files, documents, UUID(str(owner)), UUID(str(project)), UUID(str(version_id)))
            for dataset in datasets:
                if dataset.state == "validating":
                    tasks.validate_dataset(str(dataset.public_id), str(owner), dataset.version)
                    dataset.refresh_from_db(fields=["state"])
                self.stdout.write(f"{dataset.file_name} {dataset.public_id} {dataset.state}")
            if any(dataset.state in {"failed", "validating"} for dataset in datasets):
                raise ValueError("One or more mapped files are invalid or awaiting validation.")
        except (AttributeError, KeyError, TypeError, ValueError, OSError, BotoCoreError, ClientError,
                service.DatasetError) as error:
            raise CommandError(str(error)) from error
