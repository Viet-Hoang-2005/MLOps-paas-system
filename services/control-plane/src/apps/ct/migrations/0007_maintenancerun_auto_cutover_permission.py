from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("ct", "0006_trainingrecipe"),
    ]

    operations = [
        migrations.AlterModelOptions(
            name="maintenancerun",
            options={
                "permissions": [
                    ("auto_cutover", "Can enable automatic traffic cutover for live CT"),
                ],
            },
        ),
    ]
