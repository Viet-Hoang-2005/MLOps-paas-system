import hashlib
import json
import os
import re
import shutil
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

from src import mlops_transformer
from src.image_build import _logical_lines
from src.security import validate_archive_structure


def transformer_requirements(requirements_text):
    pins = mlops_transformer.DEPENDENCIES
    kept = []
    for line in _logical_lines(requirements_text or ""):
        stripped = line.strip()
        spec = stripped.partition("#")[0].strip()
        if not spec:
            continue
        requirement = Requirement(spec)
        name = canonicalize_name(requirement.name)
        if name not in pins:
            kept.append(stripped)
        elif requirement.marker is None or requirement.marker.evaluate():
            if requirement.url or requirement.extras or not requirement.specifier.contains(pins[name]):
                raise ValueError(f"Transformer requires {name}=={pins[name]}, incompatible with {stripped}.")
    return "\n".join([*kept, *(f"{name}=={version}" for name, version in pins.items())])


def _known_categories(transformer):
    from sklearn.compose import ColumnTransformer
    from sklearn.pipeline import Pipeline

    categories = {}

    def walk(step, cols=None):
        if isinstance(step, Pipeline):
            for _, child in step.steps:
                walk(child, cols)
        elif isinstance(step, ColumnTransformer):
            for _, child, selected in step.transformers_:
                if child in {"drop", "passthrough"} or isinstance(child, str):
                    continue
                step_cols = list(selected) if isinstance(selected, (list, tuple)) else cols
                walk(child, step_cols)
        elif cols and hasattr(step, "categories_"):
            for col, cats in zip(cols, step.categories_, strict=False):
                if len(cats) > 0 and col not in categories:
                    categories[col] = cats[0].item() if hasattr(cats[0], "item") else cats[0]

    walk(transformer)
    return categories


def _sample_value(name, prop, categories):
    if isinstance(prop, dict) and prop.get("enum"):
        return prop["enum"][0]
    raw_type = prop.get("type", "number") if isinstance(prop, dict) else "number"
    types = raw_type if isinstance(raw_type, list) else [raw_type]
    non_null = [t for t in types if t != "null"]
    primary = non_null[0] if non_null else "null"
    if primary == "string":
        value = categories.get(name, "sample")
        return str(value) if value is not None else "sample"
    if primary == "boolean":
        return False
    if primary == "integer":
        if name in categories and isinstance(categories[name], (int, float)):
            return int(categories[name])
        return int(prop.get("minimum", 0)) if isinstance(prop, dict) else 0
    if primary == "number":
        if name in categories and isinstance(categories[name], (int, float)):
            return float(categories[name])
        return float(prop.get("minimum", 0.0)) if isinstance(prop, dict) else 0.0
    return None


def _resolve_predictor_features(pyfunc_model):
    signature = pyfunc_model.metadata.signature
    expected_features = [inp.name for inp in signature.inputs] if signature and signature.inputs else None
    float64_features = []
    if signature and signature.inputs:
        for inp in signature.inputs:
            data_type = getattr(inp, "type", None)
            if getattr(data_type, "name", data_type) == "double":
                float64_features.append(inp.name)
    if not expected_features:
        raw_model = None
        if hasattr(pyfunc_model, "unwrap_python_model"):
            try:
                raw_model = pyfunc_model.unwrap_python_model()
            except Exception:
                raw_model = None
        if not raw_model and hasattr(pyfunc_model, "_model_impl"):
            raw_model = getattr(pyfunc_model._model_impl, "xgb_model", None)
        if raw_model is not None:
            if getattr(raw_model, "feature_names_in_", None) is not None:
                expected_features = list(raw_model.feature_names_in_)
            elif hasattr(raw_model, "get_booster"):
                expected_features = raw_model.get_booster().feature_names
            elif hasattr(raw_model, "feature_names"):
                expected_features = raw_model.feature_names
    return expected_features, float64_features


def validate_transformer_compatibility(serving_transformer, package_dir, flavor):
    import mlflow.pyfunc
    import pandas as pd

    schema = serving_transformer.validator.schema
    properties = schema.get("properties") or {}
    categories = _known_categories(serving_transformer.transformer)
    sample_row = {name: _sample_value(name, prop, categories) for name, prop in properties.items()}
    sample_frame = pd.DataFrame([sample_row])

    try:
        pyfunc_model = mlflow.pyfunc.load_model(str(package_dir))
        if (flavor or "").lower() in {"pytorch", "tensorflow", "keras"}:
            transformed = serving_transformer.transform(sample_frame, tensor=True)
        else:
            expected_features, float64_features = _resolve_predictor_features(pyfunc_model)
            transformed = serving_transformer.transform(
                sample_frame,
                feature_names=expected_features,
                float64_features=float64_features,
            )
        pyfunc_model.predict(transformed)
    except Exception as exc:
        raise ValueError(f"Transformer output is incompatible with the {flavor or 'predictor'} model: {exc}") from exc


def package_transformer(workspace, package_dir, download, *, flavor=""):
    if Path(os.environ["TRANSFORMER_FILENAME"]).suffix.lower() != ".skops":
        raise ValueError("Transformer must use the .skops format.")
    path = package_dir / "transformer" / "transformer.skops"
    download(os.environ["TRANSFORMER_DOWNLOAD_URL"], path, max_bytes=mlops_transformer.MAX_BYTES)
    payload = mlops_transformer.read_payload(path)
    digest = hashlib.sha256(payload).hexdigest()
    expected = os.environ.get("TRANSFORMER_CHECKSUM", "").lower()
    # Preview uploads can only expose a storage ETag, while Training outputs have SHA-256.
    if re.fullmatch(r"[a-f0-9]{64}", expected) and expected != digest:
        raise ValueError("Transformer SHA-256 differs from the Build snapshot.")
    validate_archive_structure(path, max_uncompressed_bytes=mlops_transformer.MAX_BYTES)
    validator = mlops_transformer.load_raw_schema(package_dir / "input_schema.json")
    transformer = mlops_transformer.load_transformer(payload, digest)
    if (package_dir / "MLmodel").is_file():
        serving = mlops_transformer.ServingTransformer(transformer, validator)
        validate_transformer_compatibility(serving, package_dir, flavor)

    manifest = {"filename": path.name, "format": "skops", "sha256": digest}
    manifest_path = package_dir / "transformer" / "manifest.json"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    trusted_dir = workspace / "serving-transformer"
    trusted_dir.mkdir(exist_ok=True)
    shutil.copyfile(manifest_path, trusted_dir / "manifest.json")
    shutil.copyfile(mlops_transformer.__file__, trusted_dir / "mlops_transformer.py")
    return manifest
