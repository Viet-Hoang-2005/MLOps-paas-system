from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("deployment", "0005_calibration_artifact")]

    operations = [
        migrations.AddField(model_name="deployment", name="is_staging", field=models.BooleanField(default=False)),
    ]
