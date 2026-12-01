from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("catalog", "0003_initial")]

    operations = [
        migrations.AlterField(
            model_name="previewasset",
            name="kind",
            field=models.CharField(
                max_length=40,
                choices=[
                    ("source_artifact", "Source Artifact"),
                    ("source_code", "Source Code"),
                    ("reference_data", "Reference Data"),
                    ("label_mapping", "Label Mapping"),
                    ("metrics", "Metrics"),
                    ("params", "Params"),
                    ("model_insights", "Model Insights"),
                    ("feature_importance", "Feature Importance"),
                    ("input_schema", "Input Schema"),
                    ("transformer", "Transformer"),
                ],
            ),
        ),
    ]
