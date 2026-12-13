import csv
from pathlib import Path
from uuid import UUID

from django.core.exceptions import ObjectDoesNotExist
from django.core.management.base import BaseCommand, CommandError

from apps.experiments.models import BenchmarkReport


class Command(BaseCommand):
    help = "Publish a sealed RQ1 summary and its scored windows from a trusted checkout (--pythonpath <repo>)."

    def add_arguments(self, parser):
        parser.add_argument("directory", type=Path)
        parser.add_argument("--run-index", action="append", type=Path, required=True)
        parser.add_argument("--owner", type=UUID, required=True)
        parser.add_argument("--source-kind", choices=BenchmarkReport.SOURCES, required=True)
        parser.add_argument("--name", required=True)
        parser.add_argument("--checksum", required=True)

    def handle(self, directory, run_index, owner, source_kind, name, checksum, **options):
        try:
            from apps.experiments.importer import publish
        except ImportError as exc:
            raise CommandError("Run in the Replay environment with --pythonpath <repo>.") from exc
        try:
            report = publish(directory, run_index, owner, source_kind, name.strip(), checksum.lower())
        except (OSError, ValueError, TypeError, KeyError, AttributeError, csv.Error, ObjectDoesNotExist) as exc:
            raise CommandError(f"Invalid benchmark: {exc}") from exc
        if report.missing_seeds:
            self.stderr.write(f"Missing benchmark seeds: {report.missing_seeds}")
        self.stdout.write(str(report.public_id))
