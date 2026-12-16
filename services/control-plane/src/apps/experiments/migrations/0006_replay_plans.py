import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def default_plan(apps, schema_editor):
    apps.get_model("experiments", "ReplayPlan").objects.using(schema_editor.connection.alias).get_or_create(
        name="self-service",
    )


class Migration(migrations.Migration):
    dependencies = [
        ("experiments", "0005_replaysession_label_pin_replaysession_next_window_at_and_more"),
        ("identity", "0002_self_service_group"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="ReplayPlan",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.SlugField(max_length=64, unique=True)),
                ("replay_enabled", models.BooleanField(default=True)),
                ("max_windows", models.PositiveIntegerField(blank=True, null=True)),
                ("max_predictions", models.PositiveIntegerField(blank=True, null=True)),
                ("max_candidate_vcpu_seconds", models.PositiveBigIntegerField(blank=True, null=True)),
            ],
        ),
        migrations.CreateModel(
            name="ReplayPlanAssignment",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("account", models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, to=settings.AUTH_USER_MODEL)),
                ("plan", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, to="experiments.replayplan")),
            ],
        ),
        migrations.RunPython(default_plan, migrations.RunPython.noop),
    ]
