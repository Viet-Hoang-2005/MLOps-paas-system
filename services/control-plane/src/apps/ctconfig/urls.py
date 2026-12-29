from django.urls import path

from . import api

urlpatterns = [
    path("", api.ListEndpoint.as_view()),
    path("current/", api.CurrentEndpoint.as_view()),
    path("setup/", api.SetupEndpoint.as_view()),
    path("live/", api.LiveStatusEndpoint.as_view()),
    path("live/deactivate/", api.LiveDeactivateEndpoint.as_view()),
    path("<uuid:revision_id>/activate-live/", api.LiveActivateEndpoint.as_view()),
    path("templates/", api.TemplateListEndpoint.as_view()),
    path("templates/b4/", api.TemplateEndpoint.as_view()),
    path("recipes/", api.RecipeEndpoint.as_view()),
    path("recipes/<uuid:recipe_id>/", api.RecipeDetailEndpoint.as_view()),
    path("recipes/<uuid:recipe_id>/metadata/", api.RecipeMetadataEndpoint.as_view()),
    path("recipes/validate/", api.RecipeValidateEndpoint.as_view()),
    path("recipes/dry-run/", api.RecipeDryRunEndpoint.as_view()),
    path("drafts/", api.DraftEndpoint.as_view()),
    path("validate/", api.ValidateEndpoint.as_view()),
    path("diff/", api.DiffEndpoint.as_view()),
    path("import/", api.ImportEndpoint.as_view()),
    path("<uuid:revision_id>/", api.RevisionEndpoint.as_view()),
    path("<uuid:revision_id>/metadata/", api.RevisionMetadataEndpoint.as_view()),
    path("<uuid:revision_id>/validate/", api.ValidateRevisionEndpoint.as_view()),
    path("<uuid:revision_id>/publish/", api.PublishEndpoint.as_view()),
    path("<uuid:revision_id>/export/", api.ExportEndpoint.as_view()),
    path("<uuid:revision_id>/baseline/", api.BaselineEndpoint.as_view()),
    path("<uuid:revision_id>/baseline/<uuid:baseline_id>/metadata/", api.BaselineMetadataEndpoint.as_view()),
]
