import hashlib
import numpy as np
import pandas as pd
import pytest
from jsonschema import Draft202012Validator
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import FunctionTransformer, OrdinalEncoder, StandardScaler
from skops.io import dumps
from src.mlops_transformer import ServingTransformer, load_transformer
from src.transformer_packaging import package_transformer, transformer_requirements


def test_skops_applies_fitted_preprocessing_and_validates_raw_input():
    features = pd.DataFrame({"numeric": [1, 2], "category": ["a", "b"]})
    transformer = ColumnTransformer([
        ("num", make_pipeline(SimpleImputer(strategy="median"), StandardScaler()), ["numeric"]),
        (
            "cat",
            make_pipeline(
                SimpleImputer(strategy="constant", fill_value="missing"),
                OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1),
            ),
            ["category"],
        ),
    ]).fit(features)
    payload = dumps(transformer)
    restored = load_transformer(payload, hashlib.sha256(payload).hexdigest())
    validator = Draft202012Validator({
        "type": "object",
        "properties": {"numeric": {"type": "number"}, "category": {"type": "string"}},
        "required": ["numeric", "category"],
    })
    serving = ServingTransformer(restored, validator)
    raw = pd.DataFrame({"category": ["unknown"], "numeric": [2]})
    np.testing.assert_allclose(serving.transform(raw, tensor=True), [[1, -1]])
    assert serving.transform(raw, tensor=True).dtype == np.float32
    with pytest.raises(ValueError, match="raw input schema"):
        serving.transform(pd.DataFrame({"numeric": [2]}))
    with pytest.raises(ValueError, match="columns do not match"):
        serving.transform(raw, feature_names=["wrong"])


def test_rejects_callable_transformer_step():
    transformer = make_pipeline(FunctionTransformer(), StandardScaler()).fit([[1], [2]])
    payload = dumps(transformer)
    with pytest.raises(ValueError, match="unsupported serialized types|Unsupported transformer step"):
        load_transformer(payload, hashlib.sha256(payload).hexdigest())


@pytest.mark.parametrize("engine", ["docker", "kaniko"])
def test_rejects_joblib_before_downloading(monkeypatch, engine):
    monkeypatch.setenv("BUILD_ENGINE", engine)
    monkeypatch.setenv("TRANSFORMER_FILENAME", "preprocessor.joblib")
    with pytest.raises(ValueError, match="must use the .skops format"):
        package_transformer(None, None, None)


def test_checks_digest_before_loading():
    with pytest.raises(ValueError, match="SHA-256 mismatch"):
        load_transformer(b"payload", "0" * 64)


def test_rejects_incompatible_transformer_dependency():
    assert "scikit-learn==1.7.2" in transformer_requirements("scikit-learn>=1.7 # preprocessing")
    with pytest.raises(ValueError, match="scikit-learn==1.7.2"):
        transformer_requirements("scikit-learn==1.6.0")
