from unittest.mock import MagicMock

import pytest

from apps.experiments import resilience_k8s as k8s

pytestmark = pytest.mark.django_db


class Project:
    def __init__(self, name):
        self.name = name


def api(replicas=0, ready=0):
    session = MagicMock()
    session.get.return_value.json.return_value = {
        "spec": {"replicas": replicas}, "status": {"readyReplicas": ready},
    }
    return k8s.Cluster(Project("rq2-lab-abc"), session=session, host="https://kube", token="t"), session


def test_scale_patches_only_the_test_worker_scale_subresource():
    cluster, session = api()
    cluster.scale(1)
    url = session.patch.call_args.args[0]
    assert url == "https://kube/apis/apps/v1/namespaces/mlops-paas-core/deployments/rq2-test-worker/scale"
    assert session.patch.call_args.kwargs["json"] == {"spec": {"replicas": 1}}
    assert session.patch.call_args.kwargs["headers"]["Content-Type"] == "application/merge-patch+json"


def test_reads_replicas_and_ready_pods():
    cluster, _ = api(replicas=1, ready=1)
    assert (cluster.replicas(), cluster.ready()) == (1, 1)
    cluster, _ = api(replicas=0, ready=0)
    assert cluster.ready() == 0  # a missing readyReplicas also means zero


def test_missing_ready_replicas_counts_as_zero():
    cluster, session = api()
    session.get.return_value.json.return_value = {"spec": {"replicas": 0}, "status": {}}
    assert cluster.ready() == 0


@pytest.mark.parametrize("name", ["default-project", "rq2-resilience", "", "rq2-lab"])
def test_cluster_refuses_a_project_outside_the_lab(name):
    with pytest.raises(k8s.ScopeViolation):
        k8s.Cluster(Project(name), session=MagicMock(), host="h", token="t")


@pytest.mark.parametrize("namespace,workload", [
    ("kube-system", "rq2-test-worker"), ("mlops-paas-core", "mlops-paas-celery-worker"),
])
def test_guard_refuses_other_namespaces_and_workloads(namespace, workload):
    with pytest.raises(k8s.ScopeViolation):
        k8s.check_scope(namespace=namespace, workload=workload, project=Project("rq2-lab-1"))
    k8s.check_scope(namespace="mlops-paas-core", workload="rq2-test-worker", project=Project("rq2-lab-1"))


def test_refused_target_never_reaches_the_api():
    cluster, session = api()
    cluster.namespace = "kube-system"
    with pytest.raises(k8s.ScopeViolation):
        cluster.scale(1)
    session.patch.assert_not_called()
    session.get.assert_not_called()


def test_scale_above_one_is_refused():
    cluster, session = api()
    with pytest.raises(k8s.ScopeViolation):
        cluster.scale(2)
    session.patch.assert_not_called()
