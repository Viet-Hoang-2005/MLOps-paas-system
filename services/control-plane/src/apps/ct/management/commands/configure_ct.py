from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist
from django.core.management.base import BaseCommand, CommandError
from rest_framework.exceptions import ValidationError

from apps.ct.bootstrap import command_error, provision, read_json, register_replay


class Command(BaseCommand):
    help = "Provision a checksum-pinned CT episode or register a Replay window."

    def add_arguments(self, parser):
        actions = parser.add_subparsers(dest="action", required=True)
        create = actions.add_parser("provision")
        for option in ("project", "model", "lock", "baseline", "episode", "deadline"):
            create.add_argument(f"--{option}", required=True)
        create.add_argument("--mode", choices=("live", "replay"), default="live")
        for pool in ("verify", "train", "gate"):
            create.add_argument(f"--{pool}", required=True, type=int)
        create.add_argument("--seed", required=True, type=int)
        create.add_argument("--window-seconds", default=900, type=int)
        create.add_argument("--grace-seconds", default=120, type=int)
        create.add_argument("--automation-snapshot")
        create.add_argument("--automation-recipe")
        create.add_argument("--training-cpu-profile", choices=("small", "medium", "large"))
        replay = actions.add_parser("register-replay")
        replay.add_argument("--project", required=True)
        replay.add_argument("--manifest", required=True)

    def handle(self, *args, **options):
        if not settings.CT_ENABLED:
            raise CommandError("Enable CT_ENABLED before configuring an episode.")
        if not settings.DRIFT_EXECUTION_WATCH_ENABLED:
            raise CommandError("CT requires DRIFT_EXECUTION_WATCH_ENABLED.")
        try:
            if options["action"] == "provision":
                record = provision(options)
            else:
                record = register_replay(options["project"], read_json(options["manifest"]))
        except ValidationError as exc:
            raise CommandError(f"Invalid CT training resources: {exc.detail}") from exc
        except (ValueError, TypeError, KeyError, OSError, ObjectDoesNotExist) as exc:
            raise command_error(exc) from exc
        self.stdout.write(str(record.public_id))
