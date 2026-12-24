from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.experiments.models import AdminAuditLog, ReplayMatrix, ReplayPlan, ResilienceExecution


def _make_user(email, *, is_staff=False, is_superuser=False):
    User = get_user_model()
    user = User.objects.create_user(email=email, password="pw")
    user.is_staff = is_staff
    user.is_superuser = is_superuser
    user.save(update_fields=["is_staff", "is_superuser"])
    return user


@pytest.mark.django_db
def test_admin_plans_accounts_retention_and_audit_log():
    regular = _make_user("user-r4@example.com")
    staff = _make_user("staff-r4@example.com", is_staff=True)

    user_client = APIClient()
    user_client.force_authenticate(user=regular)
    staff_client = APIClient()
    staff_client.force_authenticate(user=staff)

    # Regular user is blocked from /api/admin/*
    assert user_client.get("/api/admin/plans/").status_code == 403
    assert user_client.get("/api/admin/accounts/").status_code == 403
    assert user_client.get("/api/admin/retention/").status_code == 403
    assert user_client.get("/api/admin/audit-logs/").status_code == 403

    # /api/auth/profile/ exposes is_staff and capability flags
    assert user_client.get("/api/auth/profile/").json()["is_staff"] is False
    assert staff_client.get("/api/auth/profile/").json()["is_staff"] is True

    # Staff creates and updates a ReplayPlan
    create_res = staff_client.post(
        "/api/admin/plans/",
        {
            "name": "research-pro",
            "replay_enabled": True,
            "max_windows": 64,
            "max_predictions": 100000,
            "max_candidate_vcpu_seconds": 14400,
            "max_matrix_cells": 36,
        },
        format="json",
    )
    assert create_res.status_code == 201, create_res.json()
    plan_id = create_res.json()["id"]
    assert create_res.json()["max_matrix_cells"] == 36

    patch_res = staff_client.patch(
        f"/api/admin/plans/{plan_id}/",
        {"max_matrix_cells": 48},
        format="json",
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["max_matrix_cells"] == 48

    # Staff assigns plan and toggles permissions for regular user
    assign_res = staff_client.patch(
        f"/api/admin/accounts/{regular.public_id}/plan/",
        {"plan_id": plan_id},
        format="json",
    )
    assert assign_res.status_code == 200
    assert assign_res.json()["plan_name"] == "research-pro"

    perm_res = staff_client.patch(
        f"/api/admin/accounts/{regular.public_id}/permissions/",
        {"self_service": True, "auto_cutover": True, "view_resilience": True},
        format="json",
    )
    assert perm_res.status_code == 200
    perms = perm_res.json()["permissions"]
    assert perms["self_service"] is True
    assert perms["auto_cutover"] is True
    assert perms["view_resilience"] is True

    # Staff updates retention policy and runs dry-run + execute cleanup
    ret_patch = staff_client.patch(
        "/api/admin/retention/",
        {"replay_session_retention_days": 30, "matrix_retention_days": 30},
        format="json",
    )
    assert ret_patch.status_code == 200
    assert ret_patch.json()["replay_session_retention_days"] == 30

    # Create an old completed matrix and an active matrix to verify safe cleanup
    project = ModelProject.objects.create(owner=regular, name="retention-test")
    old_matrix = ReplayMatrix.objects.create(
        project=project,
        title="Old matrix",
        state="completed",
        baseline_policy_revision_id=regular.public_id,
        checksum="a" * 64,
    )
    ReplayMatrix.objects.filter(pk=old_matrix.pk).update(updated_at=timezone.now() - timedelta(days=45))
    active_matrix = ReplayMatrix.objects.create(
        project=project,
        title="Active matrix",
        state="running",
        baseline_policy_revision_id=regular.public_id,
        checksum="b" * 64,
    )
    ReplayMatrix.objects.filter(pk=active_matrix.pk).update(updated_at=timezone.now() - timedelta(days=45))

    dry = staff_client.post("/api/admin/retention/cleanup/", {"dry_run": True}, format="json")
    assert dry.status_code == 200
    assert dry.json()["counts"]["replay_matrices"] == 1
    assert ReplayMatrix.objects.filter(pk=old_matrix.pk).exists()

    real = staff_client.post("/api/admin/retention/cleanup/", {"dry_run": False}, format="json")
    assert real.status_code == 200
    assert real.json()["counts"]["replay_matrices"] == 1
    assert not ReplayMatrix.objects.filter(pk=old_matrix.pk).exists()
    assert ReplayMatrix.objects.filter(pk=active_matrix.pk).exists()

    # Audit log recorded all operations
    logs = staff_client.get("/api/admin/audit-logs/").json()
    actions = {item["action"] for item in logs["items"]}
    assert {"plan.create", "plan.update", "plan.assign", "user.permissions.update", "retention.update", "retention.cleanup"} <= actions


@pytest.mark.django_db
def test_operator_rq2_guards_stop_and_cleanup_confirmation(monkeypatch):
    monkeypatch.setattr("apps.experiments.tasks.run_operator_resilience.delay", lambda *args, **kwargs: None)
    regular = _make_user("user-rq2@example.com")
    operator = _make_user("op-rq2@example.com", is_staff=True)
    perm = Permission.objects.get(codename="run_resilience", content_type__app_label="experiments")
    operator.user_permissions.add(perm)
    operator = get_user_model().objects.get(pk=operator.pk)

    user_client = APIClient()
    user_client.force_authenticate(user=regular)
    op_client = APIClient()
    op_client.force_authenticate(user=operator)

    # Regular user cannot access operator endpoints
    assert user_client.get("/api/experiments/resilience/operator/").status_code == 403

    prod_project = ModelProject.objects.create(owner=operator, name="prod-model")
    lab_project = ModelProject.objects.create(owner=operator, name="rq2-resilience")

    # Disabled by default when RESILIENCE_OPERATOR_WEB_ENABLED=False
    with override_settings(RESILIENCE_OPERATOR_WEB_ENABLED=False):
        meta = op_client.get("/api/experiments/resilience/operator/").json()
        assert meta["enabled"] is False
        res = op_client.post(
            "/api/experiments/resilience/operator/executions/",
            {"project_id": str(lab_project.public_id), "variant": "quota-burst", "seed": 1, "revision": "r4-test"},
            format="json",
        )
        assert res.status_code == 403

    with override_settings(RESILIENCE_OPERATOR_WEB_ENABLED=True):
        # Rejects non-isolated project
        bad_target = op_client.post(
            "/api/experiments/resilience/operator/executions/",
            {"project_id": str(prod_project.public_id), "variant": "quota-burst", "seed": 1, "revision": "r4-test"},
            format="json",
        )
        assert bad_target.status_code == 400

        # Rejects unapproved variant
        bad_variant = op_client.post(
            "/api/experiments/resilience/operator/executions/",
            {"project_id": str(lab_project.public_id), "variant": "not-approved", "seed": 1, "revision": "r4-test"},
            format="json",
        )
        assert bad_variant.status_code == 400

        # Starts approved variant on rq2-resilience
        started = op_client.post(
            "/api/experiments/resilience/operator/executions/",
            {"project_id": str(lab_project.public_id), "variant": "quota-burst", "seed": 7, "revision": "r4-test"},
            format="json",
        )
        assert started.status_code == 201, started.json()
        exec_id = started.json()["id"]
        assert started.json()["state"] == "queued"

        # Blocks concurrent RQ2 execution (409)
        dup = op_client.post(
            "/api/experiments/resilience/operator/executions/",
            {"project_id": str(lab_project.public_id), "variant": "quota-burst", "seed": 8, "revision": "r4-test"},
            format="json",
        )
        assert dup.status_code == 409

        # Stop queued execution -> transitions to stopped
        stopped = op_client.post(f"/api/experiments/resilience/operator/executions/{exec_id}/stop/", {}, format="json")
        assert stopped.status_code == 200
        assert stopped.json()["state"] == "stopped"

        # Simulate residual scratch project blocking cleanup confirmation
        scratch = ModelProject.objects.create(owner=operator, name="rq2-lab-leftover")
        ResilienceExecution.objects.filter(public_id=exec_id).update(cleanup_verified=False)
        blocked_cleanup = op_client.post(
            f"/api/experiments/resilience/operator/executions/{exec_id}/confirm-cleanup/",
            {"note": "check"},
            format="json",
        )
        assert blocked_cleanup.status_code == 409

        # After removing scratch project, confirm-cleanup succeeds and records audit
        scratch.delete()
        ok_cleanup = op_client.post(
            f"/api/experiments/resilience/operator/executions/{exec_id}/confirm-cleanup/",
            {"note": "Verified clean"},
            format="json",
        )
        assert ok_cleanup.status_code == 200
        assert ok_cleanup.json()["cleanup_verified"] is True
        assert AdminAuditLog.objects.filter(action="rq2.execution.confirm_cleanup").exists()
