from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("training", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="trainingworkspace",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="trainingjob",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
    ]
