from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from src import predict


class PredictionOutputTests(TestCase):
    def test_displays_confidence_and_optional_calibrated_probability(self):
        with TemporaryDirectory() as directory:
            csv_path = Path(directory) / "test_data.csv"
            csv_path.write_text("Label,Flow Duration\nBENIGN,42\n", encoding="utf-8")

            for probability in (None, 0.0, 0.25):
                with self.subTest(probability=probability):
                    output = StringIO()
                    with (
                        patch.object(predict, "TEST_CSV_PATH", csv_path),
                        patch.object(predict.requests, "post") as post,
                        patch.object(predict.time, "sleep", side_effect=KeyboardInterrupt),
                        redirect_stdout(output),
                    ):
                        post.return_value.status_code = 200
                        post.return_value.json.return_value = {
                            "success": True,
                            "prediction_id": "prediction-1",
                            "id": "prediction-1",
                            "prediction": 0,
                            "confidence": 87.5,
                            "positive_class_probability": probability,
                            "decision_threshold": 0.5 if probability is not None else None,
                            "calibration_version": "v1" if probability is not None else None,
                            "class_mapping": {"0": "BENIGN", "1": "DDoS"} if probability is not None else {},
                            "tenant_id": "tenant-1",
                            "project_id": "project-1",
                            "model_version_id": "version-1",
                            "engine": "ml",
                        }
                        predict.api_test_continuous()

                    self.assertIn("CORRECT | Predicted: BENIGN", output.getvalue())
                    self.assertIn("Confidence: 87.5%", output.getvalue())
                    if probability is None:
                        self.assertNotIn("Positive class probability:", output.getvalue())
                    else:
                        self.assertIn(f"Positive class probability: {probability}", output.getvalue())
