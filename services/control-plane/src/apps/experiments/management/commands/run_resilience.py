"""Run fixed RQ2 fault cases one at a time and import the sealed evidence."""

import json
import os
from pathlib import Path
from uuid import UUID

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError

from rest_framework.exceptions import ValidationError

from apps.catalog.models import ModelProject
from apps.experiments import resilience_lab
from apps.experiments.resilience_k8s import Cluster
from apps.experiments.management.commands.import_resilience import publish
from apps.experiments.resilience_runner import Attempt, TargetBusy, interruptible, seal, target_lock
from apps.experiments.rq2 import GROUPS


class Command(BaseCommand):
    help = "Run approved RQ2 variants against the isolated lab target (requires RQ2_LAB=1)."

    def add_arguments(self, parser):
        parser.add_argument("--list", action="store_true")
        parser.add_argument("--variant", action="append", default=[])
        parser.add_argument("--owner", type=UUID)
        parser.add_argument("--project", type=UUID, help="Evidence Project named rq2-resilience.")
        parser.add_argument("--seed", type=int, default=1)
        parser.add_argument("--repeats", type=int, default=1)
        parser.add_argument("--attempt", type=int, default=1)
        parser.add_argument("--revision")
        parser.add_argument("--warmup", action="store_true")
        parser.add_argument("--timeout", type=float, help="Per-case deadline in seconds; defaults to the group lock.")
        parser.add_argument("--out", type=Path, default=Path("rq2-evidence"))

    def handle(self, **o):
        if o["list"]:
            for variant, group in GROUPS.items():
                kind = "mttr" if variant in group["mttr"] else "reject"
                state = "driven" if variant in resilience_lab.SCENARIOS else "not-driven"
                self.stdout.write(f"{group['group']} {variant} {kind} {state}")
            return
        if os.environ.get("RQ2_LAB") != "1":
            raise CommandError("Refusing to run: the lab target needs RQ2_LAB=1 and an isolated database.")
        if set(o["variant"]) & resilience_lab.CLUSTER_VARIANTS and not os.environ.get("KUBERNETES_SERVICE_HOST"):
            raise CommandError("Worker variants act on the K3s test worker and must run inside the cluster.")
        unknown = [v for v in o["variant"] if v not in resilience_lab.SCENARIOS]
        if not o["variant"] or unknown or not (o["owner"] and o["project"] and o["revision"]):
            raise CommandError(f"Need --owner, --project, --revision and driven variants (bad: {unknown}).")
        owner = get_user_model().objects.get(public_id=o["owner"], is_active=True)
        project = ModelProject.objects.get(public_id=o["project"], owner=owner, name__iexact="rq2-resilience")
        settings.CT_ENABLED = True
        o["out"].mkdir(parents=True, exist_ok=True)
        try:
            with target_lock("rq2-lab"), interruptible():
                self.run_all(o, owner, project)
        except TargetBusy:
            raise CommandError("Another RQ2 case holds this target.") from None

    cluster_for = staticmethod(Cluster)

    def run_all(self, o, owner, project):
        for variant in o["variant"]:
            for repeat in range(o["repeats"]):
                setup, scenario, probe = resilience_lab.drive(variant, self.cluster_for)
                attempt = Attempt(
                    project=project, owner=owner, variant=variant, seed=o["seed"] + repeat, revision=o["revision"],
                    attempt=o["attempt"], warmup=o["warmup"], probe=probe, timeout=o["timeout"],
                )
                document = attempt.run(scenario, setup)
                path, checksum = seal(document, o["out"])
                try:
                    publish(path, checksum, owner.public_id)
                except (ValueError, ValidationError) as exc:
                    raise CommandError(f"Evidence {path} was sealed but not imported: {exc}") from exc
                self.stdout.write(json.dumps({
                    "id": document["id"], "variant": variant, "seed": attempt.seed, "outcome": document["outcome"],
                    "reason": document["reason"], "evidence": str(path), "sha256": checksum,
                    "invariants": document["invariants"],
                }))
                if reason := attempt.stop_reason():  # a failure or timeout the system caused is a sample: keep going
                    raise CommandError(f"Stopped after {variant}: {reason} ({document['reason']}).")
