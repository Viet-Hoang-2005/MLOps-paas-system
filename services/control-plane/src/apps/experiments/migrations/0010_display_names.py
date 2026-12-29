# Generated manually for Display Name Wave 7 (ReplayScenario, ReplaySession & ReplayMatrix).

import re
from django.db import migrations, models

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")


def _coerce_title(value):
    if not isinstance(value, str):
        return ""
    cleaned = _CONTROL_CHAR_RE.sub(" ", value).strip()
    return cleaned[:128].strip() if cleaned else ""


def backfill_experiments_display_names(apps, schema_editor):
    ReplayScenario = apps.get_model("experiments", "ReplayScenario")
    for scenario in ReplayScenario.objects.filter(display_name="").iterator():
        manifest = scenario.manifest if isinstance(scenario.manifest, dict) else {}
        doc = manifest.get("document") if isinstance(manifest.get("document"), dict) else {}
        title = _coerce_title(doc.get("title") or manifest.get("title") or manifest.get("name"))
        if title:
            ReplayScenario.objects.filter(pk=scenario.pk).update(display_name=title)

    ReplayMatrix = apps.get_model("experiments", "ReplayMatrix")
    for matrix in ReplayMatrix.objects.filter(display_name="").iterator():
        title = _coerce_title(matrix.title)
        if title:
            ReplayMatrix.objects.filter(pk=matrix.pk).update(display_name=title)


class Migration(migrations.Migration):

    dependencies = [
        ("experiments", "0009_ct_entitlements"),
    ]

    operations = [
        migrations.AddField(
            model_name="replayscenario",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="replaysession",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="replaymatrix",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.RunPython(backfill_experiments_display_names, migrations.RunPython.noop),
    ]
