import logging
import re

from django.conf import settings
from django.contrib.auth.models import Group

logger = logging.getLogger(__name__)


def _in_cohort(email):
    # Empty pattern enrolls nobody, so the global flag alone never opens signup to everyone.
    pattern = settings.SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN
    try:
        return bool(pattern) and re.fullmatch(pattern, email, re.IGNORECASE) is not None
    except re.error:
        # A typo in the pattern must not break signup; it enrolls nobody.
        logger.error("SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN is not a valid regex")
        return False


def enroll_self_service(user):
    if settings.SELF_SERVICE_AUTO_ENROLL and _in_cohort(user.email):
        user.groups.add(Group.objects.get(name="self-service"))
