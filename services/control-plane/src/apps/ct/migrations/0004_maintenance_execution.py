import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("ct", "0003_ctcommandreceipt_ctoutboxevent_ctservingperiod_and_more"),
        ("deployment", "0006_deployment_is_staging"),
    ]

    operations = [
        migrations.AddField(
            model_name="maintenancerun", name="build",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                                    related_name="ct_runs", to="deployment.build"),
        ),
        migrations.AddField(
            model_name="maintenancerun", name="expected_deployment",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                                    related_name="expected_ct_runs", to="deployment.deployment"),
        ),
        migrations.AddField(model_name="maintenancerun", name="candidate_baseline", field=models.JSONField(blank=True, default=dict)),
        migrations.AddField(model_name="maintenancerun", name="recipe", field=models.JSONField(blank=True, default=dict)),
        migrations.AddField(model_name="maintenancerun", name="cutover_at", field=models.DateTimeField(blank=True, null=True)),
        migrations.AddField(model_name="maintenancerun", name="last_probe_at", field=models.DateTimeField(blank=True, null=True)),
        migrations.AddField(model_name="maintenancerun", name="unhealthy_since", field=models.DateTimeField(blank=True, null=True)),
        migrations.AlterField(
            model_name="maintenancerun", name="state",
            field=models.CharField(choices=[
                ("awaiting_execution", "Awaiting Execution"), ("running", "Running"),
                ("awaiting_gate", "Awaiting Gate"), ("awaiting_update", "Awaiting Update"),
                ("verifying_cutover", "Verifying Cutover"), ("applied", "Applied"), ("held", "Held"),
                ("failed", "Failed"), ("expired", "Expired"), ("superseded", "Superseded"), ("rolled_back", "Rolled Back"),
            ], default="awaiting_execution", max_length=32),
        ),
        migrations.AlterField(
            model_name="maintenancestepattempt", name="step",
            field=models.CharField(choices=[
                ("snapshot", "Snapshot"), ("training", "Training"), ("build", "Build"),
                ("staging", "Staging"), ("baseline", "Baseline"), ("gate", "Gate"),
                ("update", "Update"), ("verify_runtime", "Verify runtime"),
            ], max_length=32),
        ),
    ]
