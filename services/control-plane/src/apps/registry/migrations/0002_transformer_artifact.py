from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("registry", "0001_initial")]

    operations = [
        migrations.RemoveConstraint(
            model_name="modelartifact", name="registry_artifact_unique_supplemental_kind"
        ),
        migrations.AlterField(
            model_name="modelartifact",
            name="kind",
            field=models.CharField(
                max_length=40,
                choices=[
                    ("source", "Source"),
                    ("source_code", "Source Code"),
                    ("reference_data", "Reference Data"),
                    ("training_output", "Training Output"),
                    ("package", "Package"),
                    ("label_mapping", "Label Mapping"),
                    ("mlflow", "MLflow"),
                    ("image", "Image"),
                    ("metrics", "Metrics"),
                    ("params", "Parameters"),
                    ("model_insights", "Model Insights"),
                    ("feature_importance", "Feature Importance"),
                    ("input_schema", "Input Schema"),
                    ("transformer", "Transformer"),
                ],
            ),
        ),
        migrations.AddConstraint(
            model_name="modelartifact",
            constraint=models.UniqueConstraint(
                fields=("version", "kind"),
                condition=models.Q(kind__in=["source_code", "reference_data", "transformer"]),
                name="registry_artifact_unique_supplemental_kind",
            ),
        ),
    ]
