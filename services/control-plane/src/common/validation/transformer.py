from pathlib import Path

from rest_framework.exceptions import ValidationError

MAX_TRANSFORMER_BYTES = 100 * 1024**2


def validate_transformer_file(name, size):
    if Path(name).suffix.lower() != ".skops":
        raise ValidationError({"transformer": "Select a .skops transformer."})
    if not 0 < size <= MAX_TRANSFORMER_BYTES:
        raise ValidationError({"transformer": "Transformer must be nonempty and at most 100 MiB."})


def validate_transformer_inputs(kinds, artifact_format="raw"):
    if "transformer" in kinds:
        if artifact_format != "raw":
            raise ValidationError({"transformer": "Transformer requires a raw model."})
        if "input_schema" not in kinds:
            raise ValidationError({"input_schema": "Provide the raw input schema when using a transformer."})
