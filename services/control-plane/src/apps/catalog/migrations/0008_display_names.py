# Generated manually for Display Name Wave 6 (Dataset).

import re
from django.db import migrations, models

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")


def _coerce_title(value):
    if not isinstance(value, str):
        return ""
    cleaned = _CONTROL_CHAR_RE.sub(" ", value).strip()
    return cleaned[:128].strip() if cleaned else ""


def backfill_dataset_display_names(apps, schema_editor):
    Dataset = apps.get_model("catalog", "Dataset")
    for dataset in Dataset.objects.filter(display_name="").iterator():
        doc = dataset.document if isinstance(dataset.document, dict) else {}
        title = _coerce_title(doc.get("title"))
        if title:
            Dataset.objects.filter(pk=dataset.pk).update(display_name=title)


class Migration(migrations.Migration):

    dependencies = [
        ("catalog", "0007_dataset_provenance"),
    ]

    operations = [
        migrations.AddField(
            model_name="dataset",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.RunPython(backfill_dataset_display_names, migrations.RunPython.noop),
    ]
