from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("catalog", "0006_datasets")]

    operations = [
        migrations.AddField(model_name="dataset", name="provenance", field=models.JSONField(blank=True, default=dict)),
    ]
