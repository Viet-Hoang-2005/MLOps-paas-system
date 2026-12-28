"""Validate GitOps App-of-apps topology, sync contracts, waves, and resource ownership."""

from __future__ import annotations

from typing import Any

import pytest
import yaml

from ..utils import (
    PRODUCTION_NAMESPACES,
    REPOSITORY_URL,
    ValidationContext,
    application_name,
    application_sources,
    find_resource,
    identity,
)

EXPECTED_SYNC_OPTIONS = {
    "ApplyOutOfSyncOnly=true",
    "ServerSideApply=true",
    "RespectIgnoreDifferences=true",
    "PruneLast=true",
    "FailOnSharedResource=true",
}


@pytest.mark.validate
def validate_gitops_application_lifecycle_and_contracts(context: ValidationContext) -> None:
    """Verify that root GitOps renders exactly 37 child Applications with required contracts."""
    applications = context.applications
    assert len(applications) == 37, (
        f"root GitOps must render exactly 37 child Applications, found {len(applications)}"
    )

    errors: list[str] = []
    for application in applications:
        name = application_name(application)
        metadata = application.get("metadata") or {}
        spec = application.get("spec") or {}
        labels = metadata.get("labels") or {}
        sources = application_sources(application)
        project = spec.get("project")
        plane = labels.get("mlops-paas.io/plane")

        if labels.get("app.kubernetes.io/part-of") != "mlops-paas":
            errors.append(f"{name} must have app.kubernetes.io/part-of=mlops-paas")
        if labels.get("mlops-paas.io/environment") != "production":
            errors.append(f"{name} must have mlops-paas.io/environment=production")
        if not labels.get("app.kubernetes.io/component"):
            errors.append(f"{name} must declare app.kubernetes.io/component")
        if spec.get("revisionHistoryLimit") != 10:
            errors.append(f"{name} must use revisionHistoryLimit=10")

        policy = spec.get("syncPolicy") or {}
        automated = policy.get("automated") or {}
        if automated != {"prune": True, "selfHeal": True, "allowEmpty": False}:
            errors.append(f"{name} must use the production automated sync contract")
        if set(policy.get("syncOptions") or []) != EXPECTED_SYNC_OPTIONS:
            errors.append(f"{name} must use the shared production sync options")

        if any(source.get("chart") for source in sources):
            expected = ("mlops-prod-addon-", "mlops-addons", "addon")
            if not (
                name.startswith(expected[0])
                and project == expected[1]
                and plane == expected[2]
            ):
                errors.append(f"Helm Application {name} must belong to addons boundary")

    assert not errors, "\n".join(errors)


@pytest.mark.validate
def validate_monitoring_secret_bootstrap(context: ValidationContext) -> None:
    """Check that root sync can install ESO before discovering its custom resource."""
    assert all(resource["kind"] != "ExternalSecret" for resource in context.root_resources)

    applications = [
        context.application("mlops-prod-addon-external-secrets"),
        context.application("mlops-prod-cluster-secret-store"),
        context.application("mlops-prod-addon-monitoring-secrets"),
        context.application("mlops-prod-addon-monitoring"),
    ]
    waves = [
        int(app["metadata"]["annotations"]["argocd.argoproj.io/sync-wave"])
        for app in applications
    ]
    assert waves[0] < waves[1] < waves[2] < waves[3]

    _, _, secret_app, monitoring = applications
    source = secret_app["spec"]["source"]
    resources = context.render(source["path"])
    secret = find_resource(resources, "ExternalSecret", "alertmanager-control-plane-webhook-sync")
    assert secret["metadata"]["namespace"] == secret_app["spec"]["destination"]["namespace"]
    assert secret["spec"]["secretStoreRef"] == {
        "kind": "ClusterSecretStore",
        "name": "aws-secrets-manager",
    }
    values = yaml.safe_load(monitoring["spec"]["source"]["helm"]["values"])
    assert secret["metadata"]["namespace"] == monitoring["spec"]["destination"]["namespace"]
    alertmanager = values["alertmanager"]
    assert "config" not in alertmanager
    assert alertmanager["alertmanagerSpec"]["useExistingSecret"] is True
    chart = context.render_helm(monitoring)
    (instance,) = [r for r in chart if r["kind"] == "Alertmanager"]
    assert secret["spec"]["target"]["name"] in instance["spec"]["secrets"]
    assert not any(r["kind"] == "Secret" and "alertmanager.yaml" in r.get("data", {}) for r in chart)

    config = find_resource(resources, "ExternalSecret", "alertmanager-config-sync")
    assert config["metadata"]["namespace"] == secret["metadata"]["namespace"]
    assert config["spec"]["secretStoreRef"] == secret["spec"]["secretStoreRef"]
    target = config["spec"]["target"]
    assert instance["spec"]["configSecret"] == target["name"]
    assert target["template"]["engineVersion"] == "v2"
    assert {
        item["secretKey"]: (item["remoteRef"]["key"], item["remoteRef"]["property"])
        for item in config["spec"]["data"]
    } == {key: ("mlops/production-secrets", key) for key in ("EMAIL_HOST_USER", "EMAIL_HOST_PASSWORD")}


@pytest.mark.validate
def validate_alertmanager_routes(context: ValidationContext) -> None:
    """Only critical alerts without a project also go to the operator."""
    app = context.application("mlops-prod-addon-monitoring-secrets")
    resources = context.render(app["spec"]["source"]["path"])
    secret = find_resource(resources, "ExternalSecret", "alertmanager-config-sync")
    raw = secret["spec"]["target"]["template"]["data"]["alertmanager.yaml"]
    # Substitute only ESO inputs. Alertmanager template expressions would also run in ESO.
    spaced = "  spaced value  "
    rendered = raw.replace("{{ .EMAIL_HOST_USER }}", "mailbox").replace(
        "{{ .EMAIL_HOST_PASSWORD }}", spaced
    )
    assert "{{" not in rendered and "@" not in rendered
    config = yaml.safe_load(rendered)
    smtp = config["global"]
    assert smtp["smtp_smarthost"] == "smtp.gmail.com:587"
    assert smtp["smtp_from"] == smtp["smtp_auth_username"] == "mailbox"
    assert smtp["smtp_auth_password"] == spaced

    receivers = {r["name"]: r for r in config["receivers"]}
    assert receivers["null"] == {"name": "null"}
    assert receivers["operator-email"]["email_configs"] == [{"to": "mailbox", "send_resolved": True}]
    webhook = receivers["control-plane-webhook"]
    assert "email_configs" not in webhook
    (endpoint,) = webhook["webhook_configs"]
    assert endpoint["url"] == (
        "http://mlops-paas-control-plane.mlops-paas-core.svc.cluster.local:8000/internal/webhooks/alerts/"
    )
    assert endpoint["http_config"]["authorization"] == {
        "type": "Bearer",
        "credentials_file": "/etc/alertmanager/secrets/alertmanager-control-plane-webhook/CONTROL_PLANE_WEBHOOK_SECRET",
    }

    # Sibling order and continue determine whether the webhook also receives a match.
    assert config["route"]["receiver"] == "control-plane-webhook"
    assert config["route"]["routes"] == [
        {"receiver": "null", "matchers": ['alertname = "Watchdog"']},
        {
            "receiver": "operator-email",
            "matchers": ['severity = "critical"', 'project_id = ""'],
            "continue": True,
        },
        {"receiver": "control-plane-webhook"},
    ]


@pytest.mark.validate
def validate_resource_ownership(context: ValidationContext) -> None:
    """Verify that no two Argo Applications claim ownership over the same Kubernetes resource."""
    errors: list[str] = []
    owners: dict[tuple[str, str, str, str], str] = {}
    helm_releases: dict[tuple[str, str], str] = {}

    from concurrent.futures import ThreadPoolExecutor

    paths_to_render = {
        source["path"]
        for app in context.applications
        for source in application_sources(app)
        if source.get("repoURL") == REPOSITORY_URL and source.get("path")
    }
    with ThreadPoolExecutor(max_workers=8) as executor:
        list(executor.map(context.render, paths_to_render))

    for application in context.applications:
        name = application_name(application)
        destination_ns = ((application.get("spec") or {}).get("destination") or {}).get("namespace", "default")
        for source in application_sources(application):
            # Skip values-only reference sources (Multiple Sources)
            if source.get("ref"):
                continue
            if source.get("repoURL") == REPOSITORY_URL and source.get("path"):
                resources = context.render(source["path"])
                for resource in resources:
                    resource_id = identity(resource)
                    if resource_id in owners:
                        errors.append(
                            f"Resource {resource_id} is owned by both {owners[resource_id]} and {name}"
                        )
                    else:
                        owners[resource_id] = name
            elif source.get("chart"):
                chart_key = (source["chart"], destination_ns)
                if chart_key in helm_releases:
                    errors.append(
                        f"Helm chart {chart_key} is declared by both {helm_releases[chart_key]} and {name}"
                    )
                else:
                    helm_releases[chart_key] = name
            else:
                errors.append(f"{name} has an unsupported Application source: {source}")
                continue

    assert not errors, "\n".join(errors)
