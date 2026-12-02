"""Packaged by the platform outside the uploaded model directory."""

import hashlib
import json
import warnings
from pathlib import Path

MAX_BYTES = 100 * 1024**2
MANIFEST = Path("/app/serving-transformer.json")
MODEL_DIR = Path("/app/model_artifact")
DEPENDENCIES = {
    "scikit-learn": "1.7.2",
    "scipy": "1.15.3",
    "joblib": "1.3.2",
    "skops": "0.16.0",
    "pandas": "2.2.1",
    "jsonschema": "4.23.0",
}


def read_payload(path):
    with path.open("rb") as handle:
        payload = handle.read(MAX_BYTES + 1)
    if not 0 < len(payload) <= MAX_BYTES:
        raise ValueError("Transformer must be nonempty and at most 100 MiB.")
    return payload


def load_transformer(payload, digest):
    from sklearn.compose import ColumnTransformer
    from sklearn.exceptions import InconsistentVersionWarning
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import MinMaxScaler, OneHotEncoder, OrdinalEncoder, RobustScaler, StandardScaler
    from skops import io as skops_io

    actual = hashlib.sha256(payload).hexdigest()
    if actual != digest:
        raise ValueError("Transformer SHA-256 mismatch.")

    with warnings.catch_warnings():
        warnings.simplefilter("error", InconsistentVersionWarning)
        trusted_types = {"numpy.dtype", "sklearn.compose._column_transformer._RemainderColsList"}
        untrusted = set(skops_io.get_untrusted_types(data=payload))
        if untrusted - trusted_types:
            raise ValueError("Transformer contains unsupported serialized types.")
        transformer = skops_io.loads(payload, trusted=sorted(untrusted))

    from sklearn.utils.validation import check_is_fitted

    def check_steps(step):
        if type(step) is Pipeline:
            for _, child in step.steps:
                check_steps(child)
        elif type(step) is ColumnTransformer:
            for _, child, _ in step.transformers:
                check_steps(child)
            check_steps(step.remainder)
        elif type(step) is str and step in {"drop", "passthrough"}:
            return
        elif type(step) not in {SimpleImputer, StandardScaler, MinMaxScaler, RobustScaler, OrdinalEncoder, OneHotEncoder}:
            raise ValueError("Unsupported transformer step.")
        if type(step) is SimpleImputer and not isinstance(step.strategy, str):
            raise ValueError("Custom imputation strategies are not supported.")

    check_steps(transformer)
    if not callable(getattr(transformer, "transform", None)):
        raise ValueError("Transformer must implement transform().")
    check_is_fitted(transformer)
    return transformer


def load_raw_schema(path):
    from jsonschema import Draft202012Validator
    from referencing import Registry

    schema = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(schema, dict) and "inputs" in schema:
        types = {
            "double": "number", "float": "number", "long": "integer", "integer": "integer",
            "boolean": "boolean", "string": "string",
        }
        properties = {item["name"]: {"type": types[item["type"]]} for item in schema["inputs"]}
        required = [item["name"] for item in schema["inputs"] if item.get("required", True)]
        schema = {"type": "object", "properties": properties, "required": required}
    if not isinstance(schema, dict) or schema.get("type") != "object" or not schema.get("properties"):
        raise ValueError("Transformer requires an object schema with named input features.")
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, registry=Registry())


def _is_missing_scalar(value, np, pd):
    if value is None:
        return True
    if isinstance(value, (float, np.floating, type(pd.NA), type(pd.NaT))):
        return bool(pd.isna(value))
    return False


def _normalize_category(value, null_tokens, missing):
    if not isinstance(value, str):
        return value
    text = value.strip()
    return missing if text.lower() in null_tokens else text


class ServingTransformer:
    def __init__(self, transformer, validator):
        self.transformer = transformer
        self.validator = validator
        self.category_null_tokens = {}
        for name, spec in validator.schema["properties"].items():
            if not isinstance(spec, dict) or "x-mlops-category-null-tokens" not in spec:
                continue
            tokens = spec["x-mlops-category-null-tokens"]
            if not isinstance(tokens, list) or any(not isinstance(token, str) for token in tokens):
                raise ValueError("x-mlops-category-null-tokens must be a list of strings.")
            self.category_null_tokens[name] = frozenset(token.strip().lower() for token in tokens)

    def transform(self, frame, *, feature_names=None, float64_features=(), tensor=False):
        import numpy as np
        import pandas as pd
        from scipy.sparse import issparse

        for record in frame.to_dict(orient="records"):
            normalized = {k: (None if _is_missing_scalar(v, np, pd) else v) for k, v in record.items()}
            if not self.validator.is_valid(normalized):
                raise ValueError("Predict input does not match the raw input schema.")
        columns = getattr(self.transformer, "feature_names_in_", list(self.validator.schema["properties"]))
        inputs = frame.reindex(columns=columns).replace({None: np.nan, pd.NA: np.nan})
        for name, tokens in self.category_null_tokens.items():
            if name in inputs:
                inputs[name] = inputs[name].map(lambda value, tokens=tokens: _normalize_category(value, tokens, np.nan))
        result = self.transformer.transform(inputs)
        if issparse(result):
            # Bound densification to the same byte limit as the input artifact.
            if result.shape[0] * result.shape[1] * max(result.dtype.itemsize, 4) > MAX_BYTES:
                raise ValueError("Transformer output exceeds the serving size limit.")
            result = result.toarray()
        if getattr(result, "ndim", None) != 2 or result.shape[0] != len(frame):
            raise ValueError("Transformer must return one row per input record.")
        if tensor:
            return np.asarray(result, dtype=np.float32)
        if feature_names:
            if not isinstance(result, pd.DataFrame):
                names = list(self.transformer.get_feature_names_out())
                result = pd.DataFrame(result, columns=names)
            if len(result.columns) != len(feature_names) or set(result.columns) != set(feature_names):
                raise ValueError("Transformer output columns do not match the predictor.")
            return result.loc[:, feature_names].astype(dict.fromkeys(float64_features, "float64"))
        return result if isinstance(result, pd.DataFrame) else pd.DataFrame(result)


def load_baked_transformer():
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if manifest.get("format") != "skops" or manifest.get("filename") != "transformer.skops":
        raise ValueError("Invalid transformer manifest.")
    payload = read_payload(MODEL_DIR / "transformer" / manifest["filename"])
    model = load_transformer(payload, manifest["sha256"])
    return ServingTransformer(model, load_raw_schema(MODEL_DIR / "input_schema.json"))
