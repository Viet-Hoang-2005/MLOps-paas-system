from pathlib import Path

from rest_framework.exceptions import ValidationError

MAX_CALIBRATION_BYTES = 16 * 1024


def validate_calibration_file(name, size_bytes):
    if Path(name).suffix.lower() != ".json" or not 0 < size_bytes <= MAX_CALIBRATION_BYTES:
        raise ValidationError({"calibration": "Select a nonempty calibration JSON file up to 16 KiB."})


def validate_calibration_inputs(kinds, flavor, artifact_format="raw"):
    if "calibration" in kinds and (
        artifact_format != "raw" or flavor not in {"sklearn", "pytorch"} or "label_mapping" not in kinds
    ):
        raise ValidationError({"calibration": "Calibration requires a raw PyTorch or scikit-learn model and label mapping."})
