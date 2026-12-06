import hashlib
import numpy as np
import pandas as pd
import pytest
from jsonschema import Draft202012Validator
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import FunctionTransformer, OrdinalEncoder, StandardScaler
from skops.io import dumps
from src.mlops_transformer import ServingTransformer, load_transformer
from src.transformer_packaging import (
    package_transformer,
    transformer_requirements,
    validate_transformer_compatibility,
)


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
    padded = pd.DataFrame({"category": [" a "], "numeric": [2]})
    np.testing.assert_allclose(serving.transform(padded, tensor=True), [[1, -1]])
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


def test_transformer_normalizes_only_annotated_categories():
    features = pd.DataFrame({"category": ["AA", np.nan, "NA", "001"]})
    transformer = ColumnTransformer([
        (
            "cat",
            make_pipeline(
                SimpleImputer(strategy="constant", fill_value="missing"),
                OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1),
            ),
            ["category"],
        ),
    ]).fit(features)
    validator = Draft202012Validator({
        "type": "object",
        "properties": {
            "category": {
                "type": ["string", "null"],
                "x-mlops-category-null-tokens": ["", "none", "null", "nan"],
            },
        },
        "required": ["category"],
    })
    raw = pd.DataFrame({"category": [" AA ", "", " NuLl ", None, "NA", "001", "unknown"]})
    clean = pd.DataFrame({"category": ["AA", np.nan, np.nan, np.nan, "NA", "001", "unknown"]})
    np.testing.assert_allclose(
        ServingTransformer(transformer, validator).transform(raw, tensor=True),
        transformer.transform(clean),
    )
    assert raw["category"].iloc[0] == " AA "
    with pytest.raises(ValueError, match="raw input schema"):
        ServingTransformer(transformer, validator).transform(pd.DataFrame({"category": [1]}))


@pytest.mark.parametrize("engine", ["docker", "buildkit", "kaniko"])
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
    assert "torch==2.6.0" in transformer_requirements("torch==2.6.0 \\\n  ; python_version >= '3.10'")
    with pytest.raises(ValueError, match="scikit-learn==1.7.2"):
        transformer_requirements("scikit-learn==1.6.0")
    with pytest.raises(ValueError, match="scikit-learn==1.7.2"):
        transformer_requirements("scikit-learn \\\n  ==1.6.0")


def test_serving_transformer_handles_nullable_pandas_values():
    features = pd.DataFrame({"count": [1, 2, 3], "segment": ["a", "b", "c"]})
    transformer = ColumnTransformer([
        ("num", SimpleImputer(strategy="median"), ["count"]),
        (
            "cat",
            make_pipeline(
                SimpleImputer(strategy="constant", fill_value="missing"),
                OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1),
            ),
            ["segment"],
        ),
    ]).fit(features)
    validator = Draft202012Validator({
        "type": "object",
        "properties": {
            "count": {"type": ["integer", "null"]},
            "segment": {"type": ["string", "null"]},
        },
        "required": ["count", "segment"],
    })
    serving = ServingTransformer(transformer, validator)
    # Mix valid integer + None so pandas promotes numeric column to float64 with NaN
    # and string column contains pd.NA / None.
    batch = pd.DataFrame({
        "count": [5, None],
        "segment": pd.Series(["a", pd.NA], dtype="object"),
    })
    result = serving.transform(batch, tensor=True)
    assert result.shape == (2, 2)


def test_validate_transformer_compatibility_checks_predictor_match(tmp_path):
    mlflow = pytest.importorskip("mlflow")
    raw_train = pd.DataFrame({"age": [20, 40, 30, 50], "city": ["hn", "hcm", "hn", "hcm"]})
    preprocessor = ColumnTransformer([
        ("num", StandardScaler(), ["age"]),
        (
            "cat",
            OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1),
            ["city"],
        ),
    ])
    preprocessor.set_output(transform="pandas")
    transformed_train = preprocessor.fit_transform(raw_train)
    clf = LogisticRegression().fit(transformed_train, [0, 1, 0, 1])

    model_dir = tmp_path / "mlflow_model"
    mlflow.sklearn.save_model(clf, str(model_dir), input_example=transformed_train.iloc[:1])

    schema = {
        "type": "object",
        "properties": {
            "age": {"type": "number"},
            "city": {"type": "string"},
        },
        "required": ["age", "city"],
    }
    serving = ServingTransformer(preprocessor, Draft202012Validator(schema))
    validate_transformer_compatibility(serving, model_dir, "sklearn")

    # Mismatched transformer producing 1 column instead of 2 must fail at build time.
    mismatched = ColumnTransformer([("num", StandardScaler(), ["age"])]).fit(raw_train)
    mismatched_serving = ServingTransformer(mismatched, Draft202012Validator(schema))
    with pytest.raises(ValueError, match="Transformer output is incompatible"):
        validate_transformer_compatibility(mismatched_serving, model_dir, "sklearn")
