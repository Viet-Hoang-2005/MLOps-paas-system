from pathlib import Path

MODEL_ARTIFACT_DIR = Path("/app/model_artifact")


def model_artifact_dir() -> Path:
    source = MODEL_ARTIFACT_DIR / "source"
    return source if source.is_dir() else MODEL_ARTIFACT_DIR


def resolve_mlflow_model_dir(source_dir: Path) -> Path:
    root_mlmodel = source_dir / "MLmodel"
    if root_mlmodel.exists():
        return source_dir

    candidates = list(source_dir.rglob("MLmodel"))
    if not candidates:
        raise FileNotFoundError("MLmodel file was not found in the model artifact.")
    return candidates[0].parent
