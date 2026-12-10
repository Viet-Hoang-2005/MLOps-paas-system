from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("ct", "0004_maintenance_execution")]

    operations = [
        migrations.AddField(
            model_name="maintenancestepattempt",
            name="workflow_observation",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
