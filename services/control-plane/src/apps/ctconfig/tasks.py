from botocore.exceptions import BotoCoreError, ClientError
from celery import shared_task
from django.conf import settings
from django.db.models import Q, Subquery
from django.http import Http404
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.scoring.models import TERMINAL_STATES, ScoringSession
from apps.scoring.service import Stop
from infrastructure.storage import S3Storage

from . import baseline
from .models import BaselineRun


@shared_task(ignore_result=True, soft_time_limit=540, time_limit=600)
def finalize_baseline(run_id):
    claimed = baseline.claim(run_id)
    if not claimed:
        return
    run, session = claimed
    try:
        outcome = baseline.result(run, session, S3Storage())
    except Stop as stop:
        baseline.finish(run, reason=stop.reason)
    except (Http404, NotFound, KeyError, ValueError):
        baseline.finish(run, reason="source_changed")
    except (BotoCoreError, ClientError, TimeoutError, OSError):
        baseline.finish(run, reason="baseline_storage_unavailable")
    else:
        baseline.finish(run, outcome=outcome)


@shared_task(ignore_result=True)
def scan_baselines():
    if not (settings.CT_ENABLED and settings.CT_SELF_SERVICE_ENABLED and settings.SCORING_ENABLED):
        return
    done = ScoringSession.objects.filter(scope="baseline", state__in=TERMINAL_STATES).values("subject_id")
    runs = BaselineRun.objects.filter(state="computing", public_id__in=Subquery(done)).filter(
        Q(lease_until__isnull=True) | Q(lease_until__lte=timezone.now()),
    )
    for run_id in list(runs.order_by("updated_at").values_list("public_id", flat=True)[:50]):
        finalize_baseline.delay(str(run_id))
