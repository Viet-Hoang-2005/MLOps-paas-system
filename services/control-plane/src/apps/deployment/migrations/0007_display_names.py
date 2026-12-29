from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("deployment", "0006_deployment_is_staging"),
    ]

    operations = [
        migrations.AddField(
            model_name="build",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="deployment",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
    ]
