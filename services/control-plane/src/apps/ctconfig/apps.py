from django.apps import AppConfig


class CTConfigConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.ctconfig"
    label = "ctconfig"

    def ready(self):
        from apps.scoring.service import register_scope

        from .baseline import source_factory, validate_scope

        register_scope("baseline", source_factory, validate_scope)
