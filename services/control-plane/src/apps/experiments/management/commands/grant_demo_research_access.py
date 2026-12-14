from uuid import UUID

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction


class Command(BaseCommand):
    help = "Grant the two Experiment permissions to an active demo owner."

    def add_arguments(self, parser):
        parser.add_argument("--owner", required=True, type=UUID)

    @transaction.atomic
    def handle(self, owner, **options):
        user = get_user_model().objects.select_for_update().filter(
            public_id=owner, is_active=True, deleted_at=None
        ).first()
        if user is None:
            raise CommandError("Active owner not found.")
        permissions = list(Permission.objects.filter(
            content_type__app_label="experiments", codename__in=("view_benchmarkreport", "control_replay")
        ))
        if len(permissions) != 2:
            raise CommandError("Expected both Experiment permissions. Check migrations.")
        user.user_permissions.add(*permissions)
        self.stdout.write(str(owner))
