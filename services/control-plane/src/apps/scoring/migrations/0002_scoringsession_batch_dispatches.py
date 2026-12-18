from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("scoring", "0001_initial")]

    operations = [
        migrations.AddField(
            model_name="scoringsession",
            name="batch_dispatches",
            field=models.PositiveBigIntegerField(null=True),
        ),
        migrations.AlterField(
            model_name="scoringsession",
            name="batch_dispatches",
            field=models.PositiveBigIntegerField(default=0, null=True),
        ),
    ]
