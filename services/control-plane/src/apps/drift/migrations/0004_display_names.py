# Generated manually for Display Name Wave 4 (DriftMonitor & DriftRun).

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("drift", "0003_driftmonitor_ct_managed"),
    ]

    operations = [
        migrations.AddField(
            model_name="driftmonitor",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="driftrun",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
    ]
