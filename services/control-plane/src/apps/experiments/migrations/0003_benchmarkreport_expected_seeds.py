from django.db import migrations, models


def seed_existing_reports(apps, schema_editor):
    reports = apps.get_model("experiments", "BenchmarkReport").objects.using(schema_editor.connection.alias)
    reports.filter(source_kind="pilot").update(expected_seeds=[1701, 1702, 1703])
    reports.exclude(source_kind="pilot").update(expected_seeds=[2101, 2102, 2103])


class Migration(migrations.Migration):
    dependencies = [("experiments", "0002_replaysession")]
    operations = [
        migrations.AddField(
            model_name="benchmarkreport",
            name="expected_seeds",
            field=models.JSONField(default=list),
        ),
        migrations.RunPython(seed_existing_reports, migrations.RunPython.noop),
    ]
