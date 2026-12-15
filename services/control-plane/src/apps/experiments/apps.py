from django.apps import AppConfig


class ExperimentsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.experiments"

    def ready(self):
        from apps.scoring import service

        from . import dataset_replay

        service.register_scope("replay", dataset_replay.ReplaySource, dataset_replay.validate_scope,
                               batch_limit=dataset_replay.batch_limit,
                               prediction_namespace=lambda session: session.subject_id)
