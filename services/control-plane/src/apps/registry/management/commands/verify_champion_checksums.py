import hashlib
import json
import sys
from pathlib import Path
from uuid import UUID

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.registry.models import ModelArtifact, ModelVersion
from ct_statistics import canonical_json
from infrastructure.storage.s3 import S3Storage


class Command(BaseCommand):
    help = "Verify registry artifact bytes against the Pilot lock and optionally repair checksums."

    def add_arguments(self, parser):
        parser.add_argument("--version-id", required=True, type=UUID, dest="version")
        parser.add_argument("--model", required=True, choices=("diabetes-logreg", "baf-mlp"))
        parser.add_argument("--lock", required=True, help="Approved Pilot lock file, or - for standard input.")
        parser.add_argument("--lock-sha256", required=True)
        parser.add_argument("--apply", action="store_true")

    def handle(self, version, model, lock, lock_sha256, apply, **options):
        try:
            pilot = json.loads(sys.stdin.read() if lock == "-" else Path(lock).read_bytes())
            embedded = pilot.pop("lock_sha256")
            champion = pilot["models"][model]["champion"]
            if embedded != lock_sha256 or hashlib.sha256(canonical_json(pilot)).hexdigest() != lock_sha256:
                raise ValueError("Pilot lock checksum mismatch.")
        except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
            raise CommandError(f"Invalid Pilot lock: {exc}") from exc
        expected = {
            kind: champion[f"{key}_sha256"]
            for kind, key in (
                ("source", "model"),
                ("calibration", "calibration"),
                ("label_mapping", "label_mapping"),
                ("input_schema", "input_schema"),
                ("transformer", "transformer"),
            )
            if f"{key}_sha256" in champion
        }
        candidate = ModelVersion.objects.filter(public_id=version, deletion_requested=False).first()
        if candidate is None:
            raise CommandError("Active version not found.")
        artifacts = list(candidate.artifacts.filter(kind__in=expected))
        if len(artifacts) != len(expected) or {asset.kind for asset in artifacts} != expected.keys():
            raise CommandError("Missing or duplicate Champion artifact.")
        storage = S3Storage()
        for asset in artifacts:
            etag = storage.head(asset.uri).etag
            if not etag or storage.compute_sha256(asset.uri, expected_etag=etag) != expected[asset.kind]:
                raise CommandError(f"Artifact bytes differ from Pilot lock: {asset.kind}")
        if apply:
            with transaction.atomic():
                if not ModelVersion.objects.select_for_update().filter(pk=candidate.pk, deletion_requested=False).first():
                    raise CommandError("Version changed during verification.")
                for asset in artifacts:
                    if ModelArtifact.objects.filter(pk=asset.pk, uri=asset.uri, checksum=asset.checksum).update(
                        checksum=expected[asset.kind]
                    ) != 1:
                        raise CommandError("Artifact changed during verification.")
        self.stdout.write(f"{version}: {len(artifacts)} verified ({'applied' if apply else 'dry run'})")
