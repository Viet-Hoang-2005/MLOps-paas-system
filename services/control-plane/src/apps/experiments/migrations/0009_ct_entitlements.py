from django.db import migrations, models


def preserve_candidate_access(apps, schema_editor):
    plans = apps.get_model("experiments", "ReplayPlan")
    plans.objects.using(schema_editor.connection.alias).update(candidate_enabled=models.F("replay_enabled"))


class Migration(migrations.Migration):
    dependencies = [("experiments", "0008_admin_governance_and_rq2_operator")]
    operations = [
        migrations.AddField("replayplan", "live_ct_enabled", models.BooleanField(default=True)),
        migrations.AddField("replayplan", "candidate_enabled", models.BooleanField(default=False)),
        migrations.RunPython(preserve_candidate_access, migrations.RunPython.noop),
    ]
