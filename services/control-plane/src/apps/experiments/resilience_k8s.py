"""Cluster access for the Runner: scale the rq2-test worker, nothing else.

The Runner's Role allows exactly this, and the guard refuses anything else before any request is built.
"""

import os
from pathlib import Path

import requests

NAMESPACE = "mlops-paas-core"
WORKLOAD = "rq2-test-worker"
QUEUE = "rq2-test"
LAB_PREFIX = "rq2-lab-"
SERVICE = Path("/var/run/secrets/kubernetes.io/serviceaccount")


class ScopeViolation(Exception):
    pass


def check_scope(*, namespace, workload, project):
    """Refuse any target outside the test namespace, the test worker and an rq2-lab-* Project."""
    if namespace != NAMESPACE or workload != WORKLOAD:
        raise ScopeViolation(f"{namespace}/{workload} is outside {NAMESPACE}/{WORKLOAD}")
    if not project.name.startswith(LAB_PREFIX) or project.name == LAB_PREFIX:
        raise ScopeViolation(f"Project {project.name!r} is not an {LAB_PREFIX}* lab Project")


class Cluster:
    def __init__(self, project, *, session=None, host=None, token=None):
        self.project, self.namespace, self.workload = project, NAMESPACE, WORKLOAD
        self.session = session or requests.Session()
        self.host = host or f"https://{os.environ['KUBERNETES_SERVICE_HOST']}:{os.environ['KUBERNETES_SERVICE_PORT']}"
        self.token = token or (SERVICE / "token").read_text().strip()
        if session is None:
            self.session.verify = str(SERVICE / "ca.crt")
        check_scope(namespace=self.namespace, workload=self.workload, project=project)

    def _url(self):
        check_scope(namespace=self.namespace, workload=self.workload, project=self.project)
        return f"{self.host}/apis/apps/v1/namespaces/{self.namespace}/deployments/{self.workload}"

    def _headers(self, **extra):
        return {"Authorization": f"Bearer {self.token}", **extra}

    def _status(self):
        response = self.session.get(self._url(), headers=self._headers(), timeout=10)
        response.raise_for_status()
        return response.json()

    def replicas(self):
        return self._status()["spec"]["replicas"]

    def ready(self):
        return self._status().get("status", {}).get("readyReplicas") or 0

    def scale(self, replicas):
        if replicas not in (0, 1):
            raise ScopeViolation("The test worker runs zero or one replica")
        response = self.session.patch(
            f"{self._url()}/scale", json={"spec": {"replicas": replicas}}, timeout=10,
            headers=self._headers(**{"Content-Type": "application/merge-patch+json"}),
        )
        response.raise_for_status()
