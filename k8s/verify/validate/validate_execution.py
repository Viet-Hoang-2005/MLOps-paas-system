"""Validate Execution Plane resources: Argo Events, Argo Workflows, RBAC, and webhook security."""

from __future__ import annotations

import re

import pytest
import yaml

from ..utils import (
    ARGO_WEBHOOK_EVENTS,
    ARGO_WORKFLOW_TEMPLATES,
    ValidationContext,
    find_resource,
    resource_namespace,
)


def _safe_parse_embedded_manifest(raw_manifest: str) -> dict:
    """Safely parse embedded Argo YAML manifest template expressions (e.g. {{=toJson(...)}})."""
    sanitized = re.sub(r"\{\{.*?\}\}", "placeholder", raw_manifest, flags=re.DOTALL)
    return yaml.safe_load(sanitized) or {}


@pytest.mark.validate
def validate_argo_events_security(context: ValidationContext) -> None:
    """Verify Argo EventSource authentication tokens, endpoint whitelists, and payload limits."""
    errors: list[str] = []
    execution = context.render("k8s/argo")
    event_source = find_resource(execution, "EventSource", "webhook-eventsource")
    assert event_source, "k8s/argo must render EventSource webhook-eventsource"

    source_spec = event_source.get("spec") or {}
    if resource_namespace(event_source) != "argo-events":
        errors.append("webhook-eventsource must run in argo-events")
    if "service" in source_spec:
        errors.append("EventSource must not generate an unmanaged webhook Service")
    if ((source_spec.get("template") or {}).get("serviceAccountName")) != "argo-eventsource-sa":
        errors.append("EventSource must use the dedicated service account argo-eventsource-sa")

    webhooks = source_spec.get("webhook") or {}
    if set(webhooks) != ARGO_WEBHOOK_EVENTS:
        errors.append(f"webhook-eventsource endpoints must match {ARGO_WEBHOOK_EVENTS}, found {set(webhooks)}")

    for event in sorted(ARGO_WEBHOOK_EVENTS):
        webhook = webhooks.get(event) or {}
        if webhook.get("authSecret") != {
            "name": "argo-events-webhook-server",
            "key": "token",
        }:
            errors.append(f"Argo webhook {event} must use dedicated authSecret argo-events-webhook-server:token")
        expected_limit = 16384 if event in {"reconcile", "ct-gate"} else 262144
        if webhook.get("maxPayloadSize") != expected_limit:
            errors.append(f"Argo webhook {event} must enforce {expected_limit} byte payload limit")

    assert not errors, "\n".join(errors)


@pytest.mark.validate
def validate_argo_event_bus(context: ValidationContext) -> None:
    """Verify Argo EventBus NATS native token authentication."""
    execution = context.render("k8s/argo")
    event_bus = find_resource(execution, "EventBus", "default")
    assert event_bus, "k8s/argo must render EventBus default"
    assert resource_namespace(event_bus) == "argo-events"
    auth = (((event_bus.get("spec") or {}).get("nats") or {}).get("native") or {}).get("auth")
    assert auth == "token", "Argo EventBus NATS must use native token auth"


@pytest.mark.validate
def validate_argo_workflows_inventory(context: ValidationContext) -> None:
    """Verify all 9 WorkflowTemplates and required ServiceAccounts exist in mlops-paas-execution."""
    execution = context.render("k8s/argo")
    templates = {
        (r.get("metadata") or {}).get("name"): r
        for r in execution
        if r.get("kind") == "WorkflowTemplate"
    }

    errors: list[str] = []
    for role, expected_name in ARGO_WORKFLOW_TEMPLATES.items():
        if expected_name not in templates:
            errors.append(f"Missing WorkflowTemplate '{expected_name}' for task '{role}'")
            continue
        tmpl = templates[expected_name]
        if resource_namespace(tmpl) != "mlops-paas-execution":
            errors.append(f"WorkflowTemplate '{expected_name}' must be in namespace 'mlops-paas-execution'")
        if tmpl.get("apiVersion") != "argoproj.io/v1alpha1":
            errors.append(f"WorkflowTemplate '{expected_name}' must use apiVersion 'argoproj.io/v1alpha1'")

    # Verify dedicated ServiceAccounts
    required_sas = {
        "argo-workflow-basic-sa",
        "argo-workflow-deploy-sa",
        "argo-workflow-training-sa",
        "argo-job-operations-sa",
    }
    sa_names = {
        (r.get("metadata") or {}).get("name")
        for r in execution
        if r.get("kind") == "ServiceAccount" and resource_namespace(r) == "mlops-paas-execution"
    }
    missing_sas = required_sas - sa_names
    if missing_sas:
        errors.append(f"Missing ServiceAccounts in mlops-paas-execution: {missing_sas}")

    assert not errors, "\n".join(errors)


@pytest.mark.validate
def validate_workflow_pod_resources(context: ValidationContext) -> None:
    """Verify workflow containers declare the CPU and memory required by quota."""
    application = context.application("mlops-prod-addon-argo-workflows")
    values = yaml.safe_load(application["spec"]["source"]["helm"]["values"])
    executor_resources = values.get("executor", {}).get("resources", {})
    errors: list[str] = []
    containers = [("Argo executor", executor_resources)]
    for workflow in context.render("k8s/argo"):
        if workflow["kind"] != "WorkflowTemplate" or resource_namespace(workflow) != "mlops-paas-execution":
            continue
        for template in workflow["spec"]["templates"]:
            name = f"{workflow['metadata']['name']}/{template['name']}"
            for kind in ("container", "script"):
                if kind in template:
                    containers.append((name, template[kind].get("resources", {})))
            for kind in ("initContainers", "sidecars"):
                for container in template.get(kind, []):
                    containers.append((f"{name}/{container['name']}", container.get("resources", {})))

    for name, resources in containers:
        for kind in ("requests", "limits"):
            for resource in ("cpu", "memory"):
                if not resources.get(kind, {}).get(resource):
                    errors.append(f"{name} must declare resources.{kind}.{resource}")
    assert not errors, "\n".join(errors)


@pytest.mark.validate
def validate_runtime_placement(context: ValidationContext) -> None:
    execution = context.render("k8s/argo")
    build = find_resource(execution, "WorkflowTemplate", "mlops-paas-model-packager-template")["spec"]
    gate = find_resource(execution, "WorkflowTemplate", "mlops-paas-evaluation-gate-template")["spec"]
    for spec in (build, gate):
        assert spec["nodeSelector"] == {"workload-type": "{{workflow.parameters.runtime_workload}}"}
        assert spec["tolerations"] == [{"key": "workload-type", "value": "user-runtime", "effect": "NoSchedule"}]
        for template in spec["templates"]:
            if template["name"] != "notify-build-exit":
                assert "nodeSelector" not in template
    assert build["volumeClaimTemplates"][0]["spec"]["storageClassName"] == (
        "{{=workflow.parameters.runtime_workload == 'worker' ? 'local-path' : 'build-gp3'}}"
    )


@pytest.mark.validate
def validate_workflow_build_task(context: ValidationContext) -> None:
    """Verify Build task: Kaniko/Skopeo pipeline, 2Gi workspace PVC, Harbor secrets, onExit callback."""
    execution = context.render("k8s/argo")
    template = find_resource(execution, "WorkflowTemplate", "mlops-paas-model-packager-template")
    assert template, "WorkflowTemplate mlops-paas-model-packager-template must exist"

    spec = template.get("spec") or {}
    assert spec.get("serviceAccountName") == "argo-workflow-basic-sa"
    assert spec.get("entrypoint") == "build-model"
    assert spec.get("onExit") == "build-exit-handler"

    # VolumeClaimTemplates
    vc_templates = spec.get("volumeClaimTemplates") or []
    workspace_vc = next(
        (v for v in vc_templates if (v.get("metadata") or {}).get("name") == "workspace"),
        None,
    )
    assert workspace_vc, "Build workflow must declare volumeClaimTemplate 'workspace'"
    vc_spec = workspace_vc.get("spec") or {}
    assert vc_spec.get("accessModes") == ["ReadWriteOnce"]
    storage_req = ((vc_spec.get("resources") or {}).get("requests") or {}).get("storage")
    assert storage_req == "10Gi", f"Workspace storage request must be 10Gi, got {storage_req}"
    assert (spec.get("volumeClaimGC") or {}).get("strategy") == "OnWorkflowCompletion"

    # Volumes check
    volumes = {v.get("name"): v for v in spec.get("volumes") or []}
    assert "harbor-config" in volumes, "Build workflow must mount harbor-config secret"
    assert (
        volumes["harbor-config"].get("secret", {}).get("secretName")
        == "harbor-registry-dockerconfig"
    )

    # Persist the result after image push so it remains available without the callback.
    step_templates = {t.get("name"): t for t in spec.get("templates") or []}
    main_step = step_templates.get("build-model")
    assert main_step, "Build workflow must have 'build-model' entrypoint template"
    step_names = [s[0].get("name") for s in main_step.get("steps") or [] if s]
    assert step_names == [
        "prepare-package",
        "build-image",
        "push-image",
        "persist-result",
        "notify-success",
    ], f"Build workflow step order mismatch: {step_names}"

    # Kaniko writes a Docker archive. Skopeo owns the registry push.
    build_tmpl = step_templates.get("build-image") or {}
    build_container = build_tmpl.get("container") or {}
    kaniko_img = build_container.get("image", "")
    assert re.fullmatch(r"ghcr\.io/osscontainertools/kaniko:v[0-9.]+@sha256:[0-9a-f]{64}", kaniko_img)
    build_args = build_container.get("args") or []
    assert "--no-push" in build_args
    assert "--tar-path=/workspace/image.tar" in build_args
    assert "--context=dir:///workspace" in build_args
    security = build_container.get("securityContext") or {}
    for profile in ("appArmorProfile", "seccompProfile"):
        assert security.get(profile, {}).get("type") == "RuntimeDefault"
    prepare_env = step_templates["prepare-package"]["container"]["env"]
    assert {"name": "BUILD_ENGINE", "value": "kaniko"} in prepare_env
    assert "harbor-config" not in {m["name"] for m in build_container.get("volumeMounts", [])}
    assert (spec.get("securityContext") or {}).get("fsGroup") == 1000
    push_container = step_templates["push-image"]["container"]
    assert "docker-archive:/workspace/image.tar" in push_container["args"]
    skopeo_img = push_container.get("image", "")
    assert "quay.io/skopeo/stable" in skopeo_img

    # OnExit callback
    exit_handler = step_templates.get("build-exit-handler")
    assert exit_handler, "Build workflow must declare 'build-exit-handler' template"
    exit_handler_step = (exit_handler.get("steps") or [[{}]])[0][0]
    assert exit_handler_step.get("template") == "notify-build-exit"
    assert exit_handler_step.get("when") == "{{workflow.status}} != Succeeded"

    exit_step = step_templates.get("notify-build-exit")
    assert exit_step, "Build workflow must declare 'notify-build-exit' template"
    assert exit_step.get("nodeSelector") == {"workload-type": "worker"}
    exit_args = (exit_step.get("container") or {}).get("args") or []
    assert "--fail-with-body" in exit_args
    assert "--connect-timeout" in exit_args and "--max-time" in exit_args
    exit_env = {e.get("name"): e for e in (exit_step.get("container") or {}).get("env") or []}
    assert "CONTROL_PLANE_WEBHOOK_SECRET" in exit_env
    secret_ref = exit_env["CONTROL_PLANE_WEBHOOK_SECRET"].get("valueFrom", {}).get("secretKeyRef", {})
    assert secret_ref.get("name") == "argo-build-callback-secret"


@pytest.mark.validate
def validate_workflow_deploy_task(context: ValidationContext) -> None:
    """Verify Deploy task: target namespace mlops-paas-serving, probe security, automountToken=false, timeout."""
    execution = context.render("k8s/argo")

    # 1. Deploy Template
    deploy_tmpl = find_resource(execution, "WorkflowTemplate", "mlops-paas-model-server-deploy-template")
    assert deploy_tmpl, "WorkflowTemplate mlops-paas-model-server-deploy-template must exist"
    spec = deploy_tmpl.get("spec") or {}
    assert spec.get("serviceAccountName") == "argo-workflow-deploy-sa"
    assert spec.get("entrypoint") == "deploy-model"
    assert spec.get("activeDeadlineSeconds") == 1800
    assert spec.get("onExit") == "report-deployment-result"

    step_templates = {t.get("name"): t for t in spec.get("templates") or []}
    apply_dep = step_templates.get("apply-deployment")
    assert apply_dep, "Deploy workflow must define apply-deployment template"
    deploy_step = step_templates["deploy-model"]["steps"][0][0]
    for parameters in (
        step_templates["deploy-model"]["inputs"]["parameters"],
        apply_dep["inputs"]["parameters"],
        deploy_step["arguments"]["parameters"],
    ):
        assert "model_uri" not in {p["name"] for p in parameters}
    entry_params = {p["name"]: p for p in step_templates["deploy-model"]["inputs"]["parameters"]}
    step_args = {p["name"]: p["value"] for p in deploy_step["arguments"]["parameters"]}
    assert entry_params["decision_threshold"]["default"] == ""
    assert "decision_threshold" in {p["name"] for p in apply_dep["inputs"]["parameters"]}
    assert step_args["decision_threshold"] == "{{inputs.parameters.decision_threshold}}"
    raw_manifest = (apply_dep.get("resource") or {}).get("manifest", "")
    assert "name: DECISION_THRESHOLD, value: {{=toJson(inputs.parameters.decision_threshold)}}" in raw_manifest
    dep_manifest = _safe_parse_embedded_manifest(raw_manifest)

    # Validate target namespace and Pod security
    assert dep_manifest.get("metadata", {}).get("namespace") == "mlops-paas-serving"
    pod_spec = (dep_manifest.get("spec", {}).get("template", {})).get("spec", {})
    assert pod_spec.get("automountServiceAccountToken") is False, (
        "Serving pod must not mount K8s ServiceAccount token"
    )
    assert "workload-type: {{=toJson(workflow.parameters.runtime_workload)}}" in raw_manifest
    assert pod_spec["tolerations"] == [{"key": "workload-type", "value": "user-runtime", "effect": "NoSchedule"}]
    container = pod_spec.get("containers", [{}])[0]
    assert "MODEL_URI" not in {e["name"] for e in container["env"]}
    assert "DECISION_THRESHOLD" in {e["name"] for e in container["env"]}
    assert "inputs.parameters.model_type == 'dl' ? '2Gi' : '1Gi'" in raw_manifest
    assert "startupProbe" in container and "readinessProbe" in container
    assert container["readinessProbe"]["failureThreshold"] <= 5


@pytest.mark.validate
def validate_workflow_evidently_task(context: ValidationContext) -> None:
    """Verify Evidently task: worker nodeSelector, multi-tenancy labels, envFrom secrets, resource caps."""
    execution = context.render("k8s/argo")
    template = find_resource(execution, "WorkflowTemplate", "mlops-paas-evidently-template")
    assert template, "WorkflowTemplate mlops-paas-evidently-template must exist"

    spec = template.get("spec") or {}
    assert spec.get("serviceAccountName") == "argo-workflow-basic-sa"
    assert spec.get("entrypoint") == "run-evidently"

    # Multi-tenancy labels
    pod_labels = (spec.get("podMetadata") or {}).get("labels") or {}
    assert "mlops-paas.io/drift-run-id" in pod_labels
    assert "mlops-paas.io/project-id" in pod_labels
    assert "mlops-paas.io/tenant-id" in pod_labels

    templates = {t.get("name"): t for t in spec.get("templates") or []}
    evidently_step = templates.get("run-evidently")
    assert evidently_step, "Evidently workflow must define 'run-evidently' template"
    assert (evidently_step.get("nodeSelector") or {}).get("workload-type") == "worker"

    container = evidently_step.get("container") or {}
    assert "mlops-paas-evidently" in container.get("image", "")

    # envFrom checks
    env_from = container.get("envFrom") or []
    secret_refs = [e.get("secretRef", {}).get("name") for e in env_from if "secretRef" in e]
    cm_refs = [e.get("configMapRef", {}).get("name") for e in env_from if "configMapRef" in e]
    assert "argo-evidently-secret" in secret_refs
    assert "mlops-paas-execution-config" in cm_refs

    # Resource caps
    resources = container.get("resources") or {}
    assert ((resources.get("limits") or {}).get("memory")) == "2Gi"

    # Contract checks: MODEL_URI removed in favor of presigned URL flow
    input_params = {p.get("name") for p in (evidently_step.get("inputs") or {}).get("parameters") or []}
    env_vars = {e.get("name"): e.get("value") for e in container.get("env") or []}
    assert "model_uri" not in input_params
    assert "MODEL_URI" not in env_vars
    assert "CONTROL_PLANE_INTERNAL_URL" in env_vars


@pytest.mark.validate
def validate_workflow_training_task(context: ValidationContext) -> None:
    from ..trainer import patch_pod, trainjob
    execution = context.render("k8s/argo")
    template = find_resource(execution, "WorkflowTemplate", "mlops-paas-training-pipeline-template")
    spec = template["spec"]
    assert spec["serviceAccountName"] == "argo-workflow-training-sa"
    assert spec["entrypoint"] == "training-pipeline" and spec["onExit"] == "report-status"
    templates = {t["name"]: t for t in spec["templates"]}
    steps = templates["training-pipeline"]["steps"][0]
    assert {s["name"] for s in steps} == {"run-cpu-train-job", "run-gpu-train-job"}
    assert "!= 'gpu'" in steps[0]["when"] and "== 'gpu'" in steps[1]["when"]
    assert templates["wait-training"]["container"]["command"] == ["python", "/ops/job_ops.py", "wait-training"]
    assert templates["wait-training"].get("nodeSelector") == {"workload-type": "worker"}
    assert templates["report-status"].get("nodeSelector") == {"workload-type": "worker"}
    assert (templates["report-status"].get("retryStrategy") or {}).get("limit") == "5"
    report_status_args = templates["report-status"]["container"]["args"]
    assert "--fail-with-body" in report_status_args
    assert "--connect-timeout" in report_status_args and "--max-time" in report_status_args
    for name in ("cpu-train-job", "gpu-train-job"):
        resource = templates[name]["resource"]
        assert resource["action"] == "create" and not resource["setOwnerReference"]
        job = trainjob(name)
        assert job["apiVersion"] == "trainer.kubeflow.org/v1alpha1" and job["kind"] == "TrainJob"
        assert job["metadata"]["namespace"] == "mlops-paas-training"
        assert job["spec"]["trainer"]["numNodes"] == 1
        assert job["spec"]["activeDeadlineSeconds"] == 2760
    for model, expected in (("t4", ["g4dn.xlarge", "g4dn.2xlarge"]), ("a10g", ["g5.xlarge", "g5.2xlarge"])):
        job = trainjob("gpu-train-job", model)
        pod = patch_pod(job)["spec"]
        expression = pod["affinity"]["nodeAffinity"]["requiredDuringSchedulingIgnoredDuringExecution"]["nodeSelectorTerms"][0]["matchExpressions"][0]
        assert expression["key"] == "node.kubernetes.io/instance-type" and expression["values"] == expected
        for mode in ("requests", "limits"):
            assert str(job["spec"]["trainer"]["resourcesPerNode"][mode]["nvidia.com/gpu"]) == "1"
    sensor = find_resource(execution, "Sensor", "model-sensor")
    dependency = next(d for d in sensor["spec"]["dependencies"] if d["name"] == "train-dep")
    gpu_filter = next(item for item in dependency["filters"]["exprs"] if "accelerator_count" in item["expr"])
    assert 'accelerator_count == 1' in gpu_filter["expr"]
    assert 'accelerator_model == "t4"' in gpu_filter["expr"] and 'accelerator_model == "a10g"' in gpu_filter["expr"]


@pytest.mark.validate
def validate_workflow_operations_task(context: ValidationContext) -> None:
    """Verify Operations tasks: retry backoff, activeDeadline, TTL tombstone, job_ops.py contract."""
    execution = context.render("k8s/argo")

    # 1. Submit template
    submit_tmpl = find_resource(execution, "WorkflowTemplate", "mlops-paas-job-submit-template")
    assert submit_tmpl, "WorkflowTemplate mlops-paas-job-submit-template must exist"
    sub_spec = submit_tmpl.get("spec") or {}
    assert sub_spec.get("serviceAccountName") == "argo-job-operations-sa"
    assert sub_spec.get("activeDeadlineSeconds") == 240
    assert (sub_spec.get("ttlStrategy") or {}).get("secondsAfterCompletion") == 300
    assert (sub_spec.get("podGC") or {}).get("strategy") == "OnPodCompletion"

    sub_step = (sub_spec.get("templates") or [{}])[0]
    retry = sub_step.get("retryStrategy") or {}
    assert retry.get("limit") == "3"
    assert retry.get("backoff", {}).get("duration") == "2s"
    assert retry.get("backoff", {}).get("maxDuration") == "30s"
    cmd = (sub_step.get("container") or {}).get("command") or []
    assert cmd == ["python", "/ops/job_ops.py", "submit"]

    # 2. Reconcile template
    rec_tmpl = find_resource(execution, "WorkflowTemplate", "mlops-paas-job-reconcile-template")
    assert rec_tmpl, "WorkflowTemplate mlops-paas-job-reconcile-template must exist"
    rec_step = (rec_tmpl.get("spec", {}).get("templates") or [{}])[0]
    rec_cmd = (rec_step.get("container") or {}).get("command") or []
    assert rec_cmd == ["python", "/ops/job_ops.py", "reconcile"]

    # 3. Tombstone template
    tombstone_tmpl = find_resource(execution, "WorkflowTemplate", "mlops-paas-job-tombstone-template")
    assert tombstone_tmpl, "WorkflowTemplate mlops-paas-job-tombstone-template must exist"
    tomb_spec = tombstone_tmpl.get("spec") or {}
    assert tomb_spec.get("serviceAccountName") == "argo-workflow-basic-sa"
    assert (tomb_spec.get("ttlStrategy") or {}).get("secondsAfterCompletion") == 300
    assert (tomb_spec.get("podGC") or {}).get("strategy") == "OnPodCompletion"
    tomb_step = (tomb_spec.get("templates") or [{}])[0]
    assert (tomb_step.get("container") or {}).get("command") == ["true"]

    # 4. Script validation in job_ops.py
    script_path = (
        context.source_root
        / "k8s"
        / "argo"
        / "workflows"
        / "operations"
        / "scripts"
        / "job_ops.py"
    )
    assert script_path.exists(), "job_ops.py script must exist"
    content = script_path.read_text(encoding="utf-8")
    assert 'UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"' in content
    assert '"T-" + UUID' in content
    assert "TOMBSTONE_TTL_SECONDS = 7 * 24 * 3600" in content

    import importlib.util

    spec = importlib.util.spec_from_file_location("job_ops_validate", script_path)
    job_ops = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(job_ops)

    class FakeApi:
        def __init__(self, responses):
            self.responses = responses

        def request(self, method, path, body=None):
            if method == "PATCH":
                return {}
            val = self.responses.get(path)
            if val is None and "?" in path:
                return {"items": []}
            return val

    build_payload = {
        "kind": "build",
        "resource_id": "11111111-1111-1111-1111-111111111111",
        "project_id": "22222222-2222-2222-2222-222222222222",
        "tenant_id": "T-33333333-3333-3333-3333-333333333333",
        "stop": False,
    }
    b_name, b_labels = job_ops.identity(build_payload, "build")
    assert job_ops.reconcile(
        FakeApi({f"/apis/argoproj.io/v1alpha1/namespaces/mlops-paas-execution/workflows/{b_name}": {"metadata": {"name": b_name, "labels": b_labels}, "status": {"phase": "Succeeded"}}}),
        build_payload,
    )["status"] == "completed"
    assert job_ops.reconcile(FakeApi({}), build_payload)["status"] == "not_found"

    dep_payload = {**build_payload, "kind": "deployment"}
    d_name, d_labels = job_ops.identity(dep_payload, "deployment")
    assert job_ops.reconcile(
        FakeApi({
            f"/apis/apps/v1/namespaces/mlops-paas-serving/deployments/{d_name}": {
                "metadata": {"name": d_name, "labels": d_labels, "generation": 1},
                "status": {"availableReplicas": 1, "observedGeneration": 1},
            },
            f"/api/v1/namespaces/mlops-paas-serving/services/{d_name}-svc": {
                "metadata": {"labels": d_labels},
            },
        }),
        dep_payload,
    )["status"] == "completed"
    assert job_ops.reconcile(FakeApi({}), dep_payload)["status"] == "not_found"

    gate_payload = {**build_payload, "kind": "ct-gate", "run_id": dep_payload["resource_id"]}
    name, labels = job_ops.identity(gate_payload, "ct-gate")
    path = job_ops.workflow_path(name)
    uid, checksum = "44444444-4444-4444-4444-444444444444", "a" * 64
    workflow = {
        "metadata": {"uid": uid, "labels": labels},
        "spec": {"workflowTemplateRef": {"name": "mlops-paas-evaluation-gate-template"}},
        "status": {"phase": "Succeeded", "outputs": {"parameters": [{"name": "result-sha256", "value": checksum}]}},
    }
    assert job_ops.reconcile(FakeApi({path: workflow}), gate_payload) == {
        "status": "completed", "workflow_uid": uid, "sha256": checksum,
    }
    assert job_ops.reconcile(FakeApi({path: workflow}), {**gate_payload, "stop": True}) == {
        "status": "stopped", "workflow_uid": uid, "tombstone": False,
    }


@pytest.mark.validate
def validate_workflow_rbac_isolation(context: ValidationContext) -> None:
    """Verify least-privilege scoping across execution, serving, and training planes."""
    execution = context.render("k8s/argo")

    roles = [r for r in execution if r.get("kind") == "Role"]
    errors: list[str] = []

    # Ensure no role grants wildcard '*' verbs or resources
    for role in roles:
        role_name = (role.get("metadata") or {}).get("name", "")
        role_ns = resource_namespace(role)
        for rule in (role.get("rules") or []):
            verbs = rule.get("verbs", [])
            resources = rule.get("resources", [])
            if "*" in verbs and "*" in resources:
                errors.append(f"Role '{role_name}' in '{role_ns}' must not grant wildcard '*' on '*'")

    # Specific RBAC constraints:
    # 1. argo-workflow-deploy in mlops-paas-serving: apps + core services only
    deploy_role = find_resource(roles, "Role", "argo-workflow-deploy")
    assert deploy_role, "Role argo-workflow-deploy must exist"
    assert resource_namespace(deploy_role) == "mlops-paas-serving"
    deploy_groups = {g for rule in deploy_role.get("rules", []) for g in rule.get("apiGroups", [])}
    assert deploy_groups.issubset({"", "apps"}), f"Deploy role exceeded scope: {deploy_groups}"

    # 2. argo-training-job-role in mlops-paas-training: trainer.kubeflow.org + core pods/logs/events only
    training_role = find_resource(roles, "Role", "argo-training-job-role")
    assert training_role, "Role argo-training-job-role must exist"
    assert resource_namespace(training_role) == "mlops-paas-training"
    training_groups = {g for rule in training_role.get("rules", []) for g in rule.get("apiGroups", [])}
    assert training_groups.issubset({"", "trainer.kubeflow.org"}), f"Training role exceeded scope: {training_groups}"

    # 3. argo-job-operations in mlops-paas-execution
    ops_role = find_resource(roles, "Role", "argo-job-operations")
    assert ops_role, "Role argo-job-operations must exist"
    assert resource_namespace(ops_role) == "mlops-paas-execution"

    assert not errors, "\n".join(errors)


@pytest.mark.validate
def validate_workflow_network_policies(context: ValidationContext) -> None:
    """Verify network policies enforce domain isolation and deny AWS IMDS metadata access."""
    execution = context.render("k8s/argo")
    netpols = {
        ((r.get("metadata") or {}).get("namespace"), (r.get("metadata") or {}).get("name")): r
        for r in execution
        if r.get("kind") == "NetworkPolicy"
    }

    required_policies = {
        ("mlops-paas-execution", "np-mlops-paas-model-packager"),
        ("mlops-paas-serving", "np-mlops-paas-serving"),
        ("mlops-paas-execution", "np-mlops-paas-deploy-execution"),
        ("mlops-paas-execution", "np-mlops-paas-evidently"),
        ("mlops-paas-execution", "np-mlops-paas-evaluation-gate"),
        ("mlops-paas-training", "np-mlops-paas-training"),
        ("mlops-paas-execution", "np-mlops-paas-training-execution"),
        ("mlops-paas-execution", "np-mlops-paas-job-operations"),
        ("mlops-paas-execution", "default-deny-all-ingress-execution"),
    }
    missing = required_policies - set(netpols)
    assert not missing, f"Missing workflow NetworkPolicies: {missing}"

    # Verify IMDS metadata is denied in packaging policy
    packager_policy = netpols[("mlops-paas-execution", "np-mlops-paas-model-packager")]
    egress_rules = (packager_policy.get("spec") or {}).get("egress") or []
    has_imds_block = False
    for rule in egress_rules:
        for to_target in rule.get("to") or []:
            ip_block = to_target.get("ipBlock") or {}
            if "169.254.169.254/32" in ip_block.get("except", []):
                has_imds_block = True
    assert has_imds_block, "Packager NetworkPolicy must explicitly block AWS IMDS (169.254.169.254/32)"
