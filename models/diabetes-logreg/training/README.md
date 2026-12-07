# Diabetes-Logreg MLOps-PaaS Training

Script huấn luyện mô hình **Logistic Regression** (Scikit-learn) dự đoán nguy cơ bệnh nhân tiểu đường tái nhập viện trong vòng 30 ngày, tuân thủ hợp đồng Workspace & Output v2 của nền tảng **MLOps-PaaS**.

## Chuẩn bị dữ liệu (`training_data.csv` & `test_data.csv`)

Chạy script từ thư mục gốc repository để tiền xử lý dữ liệu thô `diabetic_data.csv` và tách đều 80% / 20% theo `patient_nbr` (`StratifiedGroupKFold(n_splits=5)`):

```powershell
python scripts/prepare_diabetes_data.py
```

Kết quả được xuất ra `models/diabetes-logreg/data/`:
- `training_data.csv` (80%): dùng làm dữ liệu huấn luyện trong workspace.
- `test_data.csv` (20%): dùng cho kiểm thử dự đoán (*Run prediction test*) và kiểm tra Data Drift (*Drift Monitoring*).

## Chạy trên nền tảng MLOps-PaaS

Tạo Training Job (hoặc Workspace), upload các file sau vào **Input**, chọn `train.py` làm entry point và chọn Framework **Scikit-learn**:

```text
Input/
├── train.py
├── requirements.txt
├── config.json
├── feature_schema.json
└── data/
    └── training_data.csv
```

Không cần cấu hình biến môi trường MLflow thủ công: nền tảng tự cấp tracking capability khi chạy.

## Outputs được tạo

```text
SM_MODEL_DIR/
  model.joblib
SM_OUTPUT_DIR/
  label_mapping.json
  input_schema.json
  metrics.json
  params.json
  feature_importance.json
  model_insights.json
  training_report.json
```

Khi gán vào Model Project (`Project assignment`), bạn có thể chọn `model.joblib` cùng 6 file JSON tương ứng (`label_mapping`, `input_schema`, `metrics`, `params`, `model_insights`, `feature_importance`). Nhãn trong `label_mapping.json` khớp trực tiếp với cột `Label` của `test_data.csv`:
- `"0"`: `"No Readmission within 30 Days"`
- `"1"`: `"Readmission within 30 Days"`

## Kiểm thử local

```powershell
python -m pytest models/diabetes-logreg/training/tests -q
```

## Calibration & Prediction Contract v1

Tạo các tập CSV tách biệt theo bệnh nhân từ thư mục gốc của repo.

```powershell
python models/diabetes-logreg/scripts/prepare_diabetes_data.py --calibration-splits --seed 445 --output-dir path/to/workspace/data
```

Upload bốn CSV bên dưới vào `Input/data/` và khai báo các đường dẫn trong
`config.json` của Workspace. Dành riêng `replay.csv` cho giai đoạn replay.
Giữ `class_weight` ở giá trị `"balanced"`.

```json
{
  "train_csv": "data/train.csv",
  "validation_csv": "data/validation.csv",
  "calibration_csv": "data/calibration.csv",
  "report_csv": "data/report.csv"
}
```

Trong Assign Training Output, chọn `model.joblib`, `label_mapping.json` và
`calibration.json` từ cùng một job. Cũng có thể upload bộ file này trong Model
Preview với định dạng Raw Model. Sau đó Build, Register và Deploy Version mới.
Metadata có Brier score trước và sau hiệu chuẩn trong `training_report.json`
và biểu đồ `calibration_reliability.png`.
## Phân tập CT và huấn luyện lại

Từ thư mục gốc repo, tạo snapshot theo nhóm bệnh nhân và kiểm tra checksum.

```bash
python models/diabetes-logreg/scripts/prepare_diabetes_data.py --ct-splits --input models/diabetes-logreg/data/diabetic_data.csv --output-dir local-snapshots
python models/dataset_snapshot.py verify local-snapshots/<snapshot-sha256>
```

Với seed `445`, các nhóm Train, Validation, Calibration và Replay khớp cách
chia ở 1.1. Nhóm Report được chia tiếp thành Reference và Historical Holdout
theo `patient_nbr`. Đưa `train.py`, `requirements.txt`, `config.json`,
`feature_schema.json` từ snapshot và bốn CSV dưới đây vào thư mục gốc
Workspace. Thêm hoặc chỉnh các khóa sau trong config.

```json
{
  "train_csv": "initial_train.csv",
  "validation_csv": "validation.csv",
  "calibration_csv": "calibration.csv",
  "report_csv": "reference.csv"
}
```

Giữ `class_weight` là `balanced`. Giữ metadata bệnh nhân, Holdout và nhãn
Replay ở ngoài Workspace. Để chạy lại, dùng `released.csv` gồm ba cột
`sample_id,pool,Label`, chỉ chứa các mẫu Replay đã mở nhãn trong pool `train`.

```bash
python models/dataset_snapshot.py retrain local-snapshots/<snapshot-sha256> released.csv retrain.csv
```

Upload `retrain.csv` và thêm `"retrain_csv": "retrain.csv"` vào config.
Nếu chạy trực tiếp bằng CLI, có thể truyền `--retrain_csv retrain.csv --calibration_csv calibration.csv`.
`training_report.json` ghi số dòng và checksum của từng đầu vào.
