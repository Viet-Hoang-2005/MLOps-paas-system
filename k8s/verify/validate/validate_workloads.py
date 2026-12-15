"""Validate Workload Plane resources: 7 microservices, Celery isolation, and base images."""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from ..utils import (
    STANDARD_APP_LABELS,
    STANDARD_MLOPS_LABELS,
    WORKLOAD_APPLICATIONS,
    ValidationContext,
    find_resource,
)


@pytest.mark.validate
def validate_replay_bundle_isolation(context: ValidationContext) -> None:
    resources = context.render("k8s/workloads/overlays/production/control-plane")
    sources = [
        r for r in resources
        if r["kind"] == "ConfigMap" and r["metadata"]["name"].startswith("rq1-bundle-source-")
    ]
    assert len(sources) == 1
    for component in ("control-plane", "celery-worker", "rq1-evaluator"):
        deployment = find_resource(resources, "Deployment", f"mlops-paas-{component}")
        pod = deployment["spec"]["template"]["spec"]
        api = component == "control-plane"
        evaluator = component == "rq1-evaluator"
        init = next(c for c in pod["initContainers"] if c["name"] in ("rq1-bundles", "public-bundle"))
        reader = "rq1-control-plane-reader" if api else "rq1-public-reader"
        assert init["envFrom"] == [
            {"configMapRef": {"name": sources[0]["metadata"]["name"]}},
            {"secretRef": {"name": reader}},
        ]
        command = init["args"][0]
        assert "fetch public /rq1/public --baf-s3" in command
        assert ("fetch provision" in command) == api
        if api:
            assert "fetch provision /rq1/provision --baf-s3" in command
            assert init["resources"]["limits"]["ephemeral-storage"] == "512Mi"
            assert next(v for v in pod["volumes"] if v["name"] == "rq1")["emptyDir"]["sizeLimit"] == "384Mi"
        claims = [v["persistentVolumeClaim"] for v in pod["volumes"] if "persistentVolumeClaim" in v]
        if evaluator:
            assert claims == [{"claimName": "rq1-baf-s3-restricted", "readOnly": True}]
            mount = next(v for v in pod["containers"][0]["volumeMounts"] if v["name"] == "labels-baf")
            assert mount["mountPath"] == "/rq1/restricted-baf" and mount["subPath"] == "age" and mount["readOnly"]
            assert pod["containers"][0]["args"] == [
                "--bundle", "/rq1/public/diabetes-logreg/1701/S0/base", "/rq1/restricted",
                "--bundle", "/rq1/public/baf-mlp/1701/S3/age", "/rq1/restricted-baf",
            ]
        else:
            assert not claims


@pytest.mark.validate
def validate_production_kafka_config(context: ValidationContext) -> None:
    kafka_keys = ("REDPANDA_BROKERS", "KAFKA_TOPIC")
    settings = {}
    for service in ("consumer", "model-server"):
        resources = context.render(f"k8s/workloads/overlays/production/{service}")
        config = find_resource(resources, "ConfigMap", f"mlops-paas-{service}-config")
        settings[service] = tuple(config["data"][key] for key in kafka_keys)
        assert all(settings[service])
        if service == "consumer":
            deployment = find_resource(resources, "Deployment", "mlops-paas-consumer")
            pod = deployment["spec"]["template"]["spec"]
            init = next(container for container in pod["initContainers"] if container["name"] == "init-kafka-topic")
            assert {"configMapRef": {"name": config["metadata"]["name"]}} in init["envFrom"]

    assert settings["consumer"] == settings["model-server"]


@pytest.mark.validate
def validate_web_service_network_path(context: ValidationContext) -> None:
    web = context.render("k8s/workloads/overlays/production/web")
    tunnel = context.render("k8s/platform/cloudflare")
    service = find_resource(web, "Service", "mlops-paas-web")
    deployment = find_resource(web, "Deployment", "mlops-paas-web")
    ingress = find_resource(web, "NetworkPolicy", "np-mlops-paas-web")
    egress = find_resource(tunnel, "NetworkPolicy", "np-cloudflared")

    service_port = next(port for port in service["spec"]["ports"] if port["port"] == 80)
    target_port = service_port["targetPort"]
    pod = deployment["spec"]["template"]
    assert any(
        port["containerPort"] == target_port
        for container in pod["spec"]["containers"]
        for port in container.get("ports", [])
    )

    selector = {"matchLabels": service["spec"]["selector"]}
    assert ingress["spec"]["podSelector"] == selector
    allowed_port = {"protocol": "TCP", "port": target_port}
    web_peer = {
        "namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": service["metadata"]["namespace"]}},
        "podSelector": selector,
    }
    for namespace, pod_selector in (
        (egress["metadata"]["namespace"], egress["spec"]["podSelector"]),
        ("kube-system", {"matchLabels": {"app.kubernetes.io/name": "traefik"}}),
    ):
        source = {
            "namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": namespace}},
            "podSelector": pod_selector,
        }
        assert any(
            source in rule["from"] and allowed_port in rule["ports"]
            for rule in ingress["spec"]["ingress"]
        ), f"Web ingress must allow {namespace} traffic to TCP/{target_port}"
    assert any(
        web_peer in rule["to"] and allowed_port in rule["ports"]
        for rule in egress["spec"]["egress"]
    ), f"Cloudflared egress must allow Web Pod traffic to TCP/{target_port}"


@pytest.mark.validate
def validate_gateway_can_fetch_control_plane_jwks(context: ValidationContext) -> None:
    resources = context.render("k8s/workloads/overlays/production/control-plane")
    policy = next(r for r in resources if r["kind"] == "NetworkPolicy"
                  and r["metadata"]["name"] == "np-mlops-paas-control-plane-jwks")
    assert policy["spec"]["podSelector"]["matchLabels"] == {
        "app.kubernetes.io/name": "mlops-paas-control-plane"
    }
    assert policy["spec"]["ingress"] == [{
        "from": [{"podSelector": {"matchLabels": {
            "app.kubernetes.io/name": "mlops-paas-model-server"
        }}}],
        "ports": [{"protocol": "TCP", "port": 8000}],
    }]


@pytest.mark.validate
def validate_control_plane_memory_scaling_has_idle_headroom(context: ValidationContext) -> None:
    resources = context.render("k8s/workloads/overlays/production/control-plane")
    hpa = next(r for r in resources if r["kind"] == "HorizontalPodAutoscaler")
    memory = next(m["resource"] for m in hpa["spec"]["metrics"] if m["resource"]["name"] == "memory")
    assert memory["target"]["type"] == "AverageValue"
    target = int(memory["target"]["averageValue"].removesuffix("Mi"))
    deployment = next(r for r in resources if r["kind"] == "Deployment" and r["metadata"]["name"] == "mlops-paas-control-plane")
    container = deployment["spec"]["template"]["spec"]["containers"][0]
    reservation = int(container["resources"]["requests"]["memory"].removesuffix("Mi"))
    limit = int(container["resources"]["limits"]["memory"].removesuffix("Mi"))
    assert reservation < target < limit
    assert hpa["spec"]["minReplicas"] == 2
    assert hpa["spec"]["maxReplicas"] >= 2


@pytest.mark.validate
def validate_control_plane_secret_refs_match_webhook_defaults(context: ValidationContext) -> None:
    """ESO default injection must not leave the Application perpetually OutOfSync."""
    defaults = {
        "conversionStrategy": "Default",
        "decodingStrategy": "None",
        "metadataPolicy": "None",
        "nullBytePolicy": "Ignore",
    }
    for resource in context.render("k8s/workloads/overlays/production/control-plane"):
        if resource.get("kind") != "ExternalSecret":
            continue
        for entry in resource["spec"].get("data", []):
            ref = entry["remoteRef"]
            assert {key: ref.get(key) for key in defaults} == defaults, resource["metadata"]["name"]


@pytest.mark.validate
def validate_workload_layout_and_images(context: ValidationContext) -> None:
    """Verify workload applications point to correct overlays and bases don't hardcode digests."""
    errors: list[str] = []
    for app_name, (service, logical_image) in WORKLOAD_APPLICATIONS.items():
        application = context.application(app_name)
        source = ((application.get("spec") or {}).get("source") or {}).get("path")
        expected = f"k8s/workloads/overlays/production/{service}"
        if source != expected:
            errors.append(
                f"{app_name} source must be {expected}, found {source or 'missing'}"
            )
        images: list[str] = []
        for resource in context.render(f"k8s/workloads/base/{service}"):
            pod_spec = ((resource.get("spec") or {}).get("template") or {}).get(
                "spec"
            ) or {}
            for field in ("initContainers", "containers"):
                images.extend(
                    container.get("image", "")
                    for container in pod_spec.get(field) or []
                    if container.get("image", "").split(":", 1)[0] == logical_image
                )
        if not images:
            errors.append(
                f"{service} base does not reference logical image {logical_image}"
            )
        errors.extend(
            f"{service} base image must not contain a tag or digest: {image}"
            for image in images
            if image != logical_image
        )
    assert not errors, "\n".join(errors)


@pytest.mark.validate
def validate_celery_process_isolation(repo_root: Path) -> None:
    """Verify that Celery worker, beat, and health-worker remain strictly isolated Deployments."""
    path = repo_root / "k8s/workloads/base/control-plane/celery.yaml"
    resources = list(yaml.safe_load_all(path.read_text(encoding="utf-8")))

    # Assert exactly 3 deployments
    deployments = [r for r in resources if r.get("kind") == "Deployment"]
    names = {r["metadata"]["name"] for r in deployments}
    assert names == {
        "mlops-paas-celery-worker",
        "mlops-paas-celery-beat",
        "mlops-paas-celery-health-worker",
    }, f"Unexpected Celery deployment names: {names}"

    # Assert Beat uses Recreate strategy
    beat = next(r for r in deployments if r["metadata"]["name"] == "mlops-paas-celery-beat")
    assert (beat.get("spec") or {}).get("strategy", {}).get("type") == "Recreate", (
        "Celery Beat must use Recreate strategy to prevent duplicate schedulers"
    )


@pytest.mark.validate
def validate_workload_standard_labels(context: ValidationContext) -> None:
    """Verify standard labels across workload bases and overlays."""
    paths = [
        "k8s/workloads/base/control-plane",
        "k8s/workloads/base/consumer",
        "k8s/workloads/base/model-server",
        "k8s/workloads/base/web",
    ]
    errors: list[str] = []
    for path in paths:
        for resource in context.render(path):
            labels = (resource.get("metadata") or {}).get("labels") or {}
            missing_app = STANDARD_APP_LABELS - set(labels.keys())
            if missing_app:
                name = (resource.get("metadata") or {}).get("name")
                errors.append(f"{path} resource {name} missing app labels: {missing_app}")
            missing_mlops = STANDARD_MLOPS_LABELS - set(labels.keys())
            if missing_mlops:
                name = (resource.get("metadata") or {}).get("name")
                errors.append(f"{path} resource {name} missing mlops labels: {missing_mlops}")
    assert not errors, "\n".join(errors)

