import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor


@pytest.mark.django_db(transaction=True)
def test_ct_entitlements_migration_preserves_existing_plan_access():
    old = [("experiments", "0008_admin_governance_and_rq2_operator")]
    new = [("experiments", "0009_ct_entitlements")]
    executor = MigrationExecutor(connection)
    executor.migrate(old)
    try:
        plan = executor.loader.project_state(old).apps.get_model("experiments", "ReplayPlan")
        plan.objects.get_or_create(name="self-service", defaults={"replay_enabled": True})
        plan.objects.create(name="migration-replay-enabled", replay_enabled=True)
        plan.objects.create(name="migration-replay-disabled", replay_enabled=False)
        executor = MigrationExecutor(connection)
        executor.migrate(new)
        plan = executor.loader.project_state(new).apps.get_model("experiments", "ReplayPlan")
        assert plan.objects.get(name="self-service").candidate_enabled is True
        assert plan.objects.get(name="migration-replay-enabled").candidate_enabled is True
        disabled = plan.objects.get(name="migration-replay-disabled")
        assert disabled.live_ct_enabled is True
        assert disabled.candidate_enabled is False
    finally:
        MigrationExecutor(connection).migrate(new)
