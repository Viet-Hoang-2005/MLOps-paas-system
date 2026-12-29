from django.db import models

from apps.ct.models.base import PublicModel


class TrainingRecipe(PublicModel):
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="training_recipes")
    display_name = models.CharField(max_length=128, blank=True, default="")
    document = models.JSONField()
    files = models.JSONField()
    checksum = models.CharField(max_length=64)

    def __str__(self):
        return str(self.public_id)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["project", "checksum"], name="ct_recipe_project_checksum")]
