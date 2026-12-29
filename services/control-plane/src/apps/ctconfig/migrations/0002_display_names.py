# Generated manually for Display Name Waves 5-6 (ConfigRevision & BaselineRun).

import re
from django.db import migrations, models

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")


def _coerce_title(value):
    if not isinstance(value, str):
        return ""
    cleaned = _CONTROL_CHAR_RE.sub(" ", value).strip()
    return cleaned[:128].strip() if cleaned else ""


def backfill_revision_display_names(apps, schema_editor):
    ConfigRevision = apps.get_model("ctconfig", "ConfigRevision")
    for revision in ConfigRevision.objects.filter(display_name="").iterator():
        doc = revision.document if isinstance(revision.document, dict) else {}
        title = _coerce_title(doc.get("title"))
        if title:
            ConfigRevision.objects.filter(pk=revision.pk).update(display_name=title)


class Migration(migrations.Migration):

    dependencies = [
        ("ctconfig", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="configrevision",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="baselinerun",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.RunPython(backfill_revision_display_names, migrations.RunPython.noop),
    ]
