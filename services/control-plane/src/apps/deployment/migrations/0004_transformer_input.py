from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("deployment", "0003_version_public_urls")]

    operations = [
        migrations.AlterField(
            model_name="buildinputasset",
            name="kind",
            field=models.CharField(
                max_length=40,
                choices=[
                    ("source_artifact", "Source Artifact"),
                    ("source_code", "Source Code"),
                    ("reference_data", "Reference Data"),
                    ("training_output", "Training Output"),
                    ("label_mapping", "Label Mapping"),
                    ("metrics", "Metrics"),
                    ("params", "Parameters"),
                    ("model_insights", "Model Insights"),
                    ("feature_importance", "Feature Importance"),
                    ("input_schema", "Input Schema"),
                    ("transformer", "Transformer"),
                ],
            ),
        ),
    ]
