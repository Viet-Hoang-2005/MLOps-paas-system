from django.conf import settings
from django.contrib.auth.models import Group


def enroll_self_service(user):
    if settings.SELF_SERVICE_AUTO_ENROLL:
        user.groups.add(Group.objects.get(name="self-service"))
