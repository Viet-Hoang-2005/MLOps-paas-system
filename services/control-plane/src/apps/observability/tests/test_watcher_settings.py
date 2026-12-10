import json
import os
import subprocess
import sys
from pathlib import Path

import pytest


@pytest.mark.parametrize(
    "deployment,training,drift",
    [
        (False, False, False),
        (True, False, False),
        (False, True, False),
        (False, False, True),
        (True, True, True),
    ],
)
def test_watch_settings_and_schedules_are_independent(deployment, training, drift):
    env = os.environ.copy()
    env.update(
        {
            "PYTHONPATH": str(Path(__file__).resolve().parents[3]),
            "EXECUTION_BACKEND": "docker",
            "TRAINING_MAX_RUNTIME_SECONDS": "86400",
            "LOCAL_DEPLOYMENT_WATCH_ENABLED": str(deployment),
            "TRAINING_EXECUTION_WATCH_ENABLED": str(training),
            "DRIFT_EXECUTION_WATCH_ENABLED": str(drift),
            # Old variables must never activate a watcher.
            "LOCAL_EXECUTION_WATCH_ENABLED": "true",
            "EXECUTION_WATCH_ENABLED": "true",
        }
    )
    script = (
        "import json; from config.settings import base; "
        "print(json.dumps({'deployment': base.LOCAL_DEPLOYMENT_WATCH_ENABLED, "
        "'training': base.TRAINING_EXECUTION_WATCH_ENABLED, 'drift': base.DRIFT_EXECUTION_WATCH_ENABLED, "
        "'deployment_scan': 'local-execution-scan' in base.CELERY_BEAT_SCHEDULE, "
        "'job_scan': 'job-execution-scan' in base.CELERY_BEAT_SCHEDULE}))"
    )
    result = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True, check=True)
    values = json.loads(result.stdout)
    assert values == {
        "deployment": deployment,
        "training": training,
        "drift": drift,
        "deployment_scan": deployment,
        "job_scan": training or drift,
    }


@pytest.mark.parametrize("backend", ["docker", "argo"])
def test_one_backend_selects_execution_defaults(backend):
    env = os.environ.copy()
    for key in ("LOCAL_DEPLOYMENT_WATCH_ENABLED", "TRAINING_EXECUTION_WATCH_ENABLED", "DRIFT_EXECUTION_WATCH_ENABLED"):
        env.pop(key, None)
    env.update(
        {
            "PYTHONPATH": str(Path(__file__).resolve().parents[3]),
            "EXECUTION_BACKEND": backend,
            "ARGO_EVENTS_BASE_URL": "http://events:12000/" if backend == "argo" else "",
            "TRAINING_BACKEND": "argo" if backend == "docker" else "docker",
            "ARGO_TRAINING_WEBHOOK_URL": "http://old-config/train",
        }
    )
    script = (
        "import json; from config.settings import base; "
        "names = ('BUILD_BACKEND', 'DEPLOYMENT_BACKEND', 'TRAINING_BACKEND', 'DRIFT_BACKEND', 'CT_GATE_BACKEND', "
        "'LOCAL_DEPLOYMENT_WATCH_ENABLED', 'TRAINING_EXECUTION_WATCH_ENABLED', 'DRIFT_EXECUTION_WATCH_ENABLED', "
        "'ARGO_BUILD_WEBHOOK_URL', 'ARGO_TRAINING_WEBHOOK_URL', 'ARGO_DRIFT_WEBHOOK_URL', "
        "'ARGO_DEPLOY_WEBHOOK_URL', 'ARGO_CT_GATE_WEBHOOK_URL', 'ARGO_RECONCILE_WEBHOOK_URL'); "
        "print(json.dumps([getattr(base, name) for name in names]))"
    )
    result = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True, check=True)
    assert json.loads(result.stdout) == [
        *([backend] * 5), backend == "docker", True, True,
        *[f"http://events:12000/{path}" if backend == "argo" else ""
          for path in ("build", "train", "drift", "deploy", "ct-gate", "reconcile")],
    ]
