"""BentoML adapter and worker lifecycle."""

import os
from typing import Any

import bentoml
import mlflow.pyfunc
from bentoml.exceptions import BadInput
from src.inference import run_calibrated_inference, run_inference
from src.loading import (
    load_decision_threshold,
    load_env_decision_threshold,
    load_label_mapping,
    model_artifact_dir,
    resolve_mlflow_model_dir,
)
from src.logging_utils import (
    RequestLoggingMiddleware,
    configure,
    current_context,
    get_logger,
    log_event,
)

logger = get_logger(__name__)


def _keep_bentoml_operational_log(record):
    return not (record.msg == "Exception on %s [%s]" and current_context().get("request_id"))


def load_runtime_model():
    model_dir = resolve_mlflow_model_dir(model_artifact_dir())
    log_event(logger, "INFO", "model_load_started", "Loading deep learning model")
    return mlflow.pyfunc.load_model(str(model_dir))


@bentoml.service(
    resources={"cpu": "2"},
    traffic={"timeout": 60},
    logging={"access": {"enabled": False}},
)
class DeepLearningModelService:
    def __init__(self):
        configure("deep-learning-serving")
        get_logger("bentoml._internal.server.http_app").addFilter(_keep_bentoml_operational_log)
        self.transformer = None
        self.input_rules = None
        self.calibration = None
        self.label_mapping = None
        self.decision_threshold = load_env_decision_threshold()
        try:
            self.model = load_runtime_model()
            try:
                source_dir = model_artifact_dir()
                mlflow_dir = resolve_mlflow_model_dir(source_dir)
                if os.getenv("MLOPS_HAS_CALIBRATION") == "1":
                    from mlops_calibration import read_calibration, read_class_mapping

                    self.calibration = read_calibration(mlflow_dir / "calibration.json", "pytorch")
                    self.label_mapping = read_class_mapping(mlflow_dir / "label_mapping.json")
                else:
                    self.label_mapping = load_label_mapping(source_dir, mlflow_dir)
                    self.decision_threshold = load_decision_threshold(source_dir, mlflow_dir)
            except FileNotFoundError:
                if os.getenv("MLOPS_HAS_CALIBRATION") == "1":
                    raise
            if os.getenv("MLOPS_HAS_INPUT_RULES") == "1":
                from mlops_input_rules import read_rules

                self.input_rules = read_rules(mlflow_dir / "input_schema.json")
            if os.getenv("MLOPS_HAS_TRANSFORMER") == "1":
                from mlops_transformer import load_baked_transformer

                self.transformer = load_baked_transformer()
            log_event(logger, "INFO", "model_loaded", "Deep learning model loaded")
        except Exception as exc:
            log_event(
                logger,
                "ERROR",
                "model_load_failed",
                "Deep learning model load failed",
                error_type=type(exc).__name__,
            )
            self.model = None

    @bentoml.api(route="/predict", batchable=False)
    def predict(self, payload: Any, ctx: bentoml.Context = None) -> dict[str, Any]:
        if self.model is None:
            raise RuntimeError("Model failed to load at startup")
        if self.input_rules:
            from mlops_input_rules import validate

            features = payload.get("features", payload) if isinstance(payload, dict) else payload
            if errors := validate(self.input_rules, features):
                ctx.response.status_code = 422
                return {"detail": errors}
        try:
            metadata = {
                "positive_class_probability": None,
                "decision_threshold": None,
                "calibration_version": None,
                "class_mapping": {},
            }
            if getattr(self, "calibration", None) is not None:
                prediction, payload_version_id, confidence, metadata = run_calibrated_inference(
                    self.model, payload, self.transformer, self.calibration, self.label_mapping
                )
            else:
                prediction, payload_version_id, confidence = run_inference(
                    self.model,
                    payload,
                    self.transformer,
                    label_mapping=self.label_mapping,
                    decision_threshold=self.decision_threshold,
                )
        except ValueError as exc:
            if self.transformer is None:
                raise
            raise BadInput("Input is incompatible with the transformer or predictor.") from exc
        model_version_id = (
            payload_version_id if payload_version_id != "unknown" else os.environ.get("MODEL_VERSION_ID", "unknown")
        )
        return {
            "success": True,
            "prediction": prediction,
            "confidence": confidence,
            **metadata,
            "project_id": os.environ.get("PROJECT_ID", "unknown"),
            "model_version_id": str(model_version_id),
            "engine": "deep-learning-serving",
        }

    @bentoml.api(route="/health", batchable=False)
    def health(self) -> dict[str, Any]:
        return {
            "status": "healthy",
            "model_loaded": self.model is not None,
            "runtime": "deep-learning-serving-bentoml",
            "project_id": os.environ.get("PROJECT_ID", "unknown"),
            "model_version_id": os.environ.get("MODEL_VERSION_ID", "unknown"),
            "engine": "deep-learning-serving",
        }


DeepLearningModelService.add_asgi_middleware(
    RequestLoggingMiddleware,
    service="deep-learning-serving",
)
