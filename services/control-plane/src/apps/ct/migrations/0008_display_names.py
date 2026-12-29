# Generated manually for Display Name Waves 5-6 (TrainingRecipe & MaintenanceRun).

import re
from django.db import migrations, models

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")


def _coerce_title(value):
    if not isinstance(value, str):
        return ""
    cleaned = _CONTROL_CHAR_RE.sub(" ", value).strip()
    return cleaned[:128].strip() if cleaned else ""


def backfill_recipe_display_names(apps, schema_editor):
    TrainingRecipe = apps.get_model("ct", "TrainingRecipe")
    for recipe in TrainingRecipe.objects.filter(display_name="").iterator():
        doc = recipe.document if isinstance(recipe.document, dict) else {}
        title = _coerce_title(doc.get("title"))
        if title:
            TrainingRecipe.objects.filter(pk=recipe.pk).update(display_name=title)


class Migration(migrations.Migration):

    dependencies = [
        ("ct", "0007_maintenancerun_auto_cutover_permission"),
    ]

    operations = [
        migrations.AddField(
            model_name="trainingrecipe",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="maintenancerun",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.RunPython(backfill_recipe_display_names, migrations.RunPython.noop),
    ]
