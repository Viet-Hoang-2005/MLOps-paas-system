from django.db import migrations


def create_self_service_group(apps, schema_editor):
    alias = schema_editor.connection.alias
    group, _ = apps.get_model("auth", "Group").objects.using(alias).get_or_create(name="self-service")
    content_types = apps.get_model("contenttypes", "ContentType").objects.using(alias)
    permissions = apps.get_model("auth", "Permission").objects.using(alias)
    for app, model, codename, name in (
        ("catalog", "dataset", "add_dataset", "Can add dataset"),
        ("ctconfig", "configrevision", "use_self_service", "Can configure CT through the self-service revisions"),
        ("scoring", "scoringsession", "run_scoring", "Can run pinned Version scoring"),
    ):
        # A fresh database creates its normal permissions after all migrations.
        content_type, _ = content_types.get_or_create(app_label=app, model=model)
        permission, _ = permissions.get_or_create(content_type=content_type, codename=codename, defaults={"name": name})
        group.permissions.add(permission)


class Migration(migrations.Migration):
    dependencies = [
        ("identity", "0001_initial"),
        ("catalog", "0006_datasets"),
        ("ctconfig", "0001_initial"),
        ("scoring", "0001_initial"),
    ]
    operations = [migrations.RunPython(create_self_service_group, migrations.RunPython.noop)]
