# BAF-MLP (Bank Account Fraud) MLOps-PaaS Training

Script huấn luyện mô hình **MLP (PyTorch `nn.Sequential`)** kèm tiền xử lý **Transformer (`preprocessor.skops`)** cho bài toán phát hiện gian lận mở tài khoản ngân hàng (`Bank Account Fraud` — NeurIPS 2022), tuân thủ hợp đồng Workspace & Output v2 của nền tảng **MLOps-PaaS**.

## Chuẩn bị dữ liệu từ `data/baf_data.csv`

Chạy script từ thư mục gốc repository để tách `models/baf-mlp/data/baf_data.csv` thành các tập cho Training, Reference Drift và Serving/Test:

```powershell
python models/baf-mlp/scripts/prepare_baf_data.py
```

Kết quả được xuất ra `models/baf-mlp/data/`:
- `training_data.csv` (`month` `0..5`, 32 cột gốc: 30 features + `fraud_bool` + `month`): dùng để huấn luyện với `train.py`.
- `reference_data.csv` (mẫu stratified 50.000 dòng từ `month` `0..5`, 30 raw features + `Label`, bỏ `month`): dùng làm **Reference data** cho Evidently Data Drift.
- `test_data.csv` (`month` `6..7`, 30 raw features + `Label`, bỏ `month`) & `test_sample.csv` (mẫu 5.000 dòng ~1 MB): dùng cho **Run prediction test** và gửi request `/predict` kiểm thử Drift.
- `drift_test_variant.csv` (10.000 dòng từ `Variant I.csv`, 30 raw features + `Label`): dùng để kích hoạt cảnh báo Data Drift.

## Tổng quan dữ liệu & kịch bản

- Dữ liệu huấn luyện: `models/baf-mlp/data/training_data.csv` (30 đặc trưng thô gồm 25 numeric + 5 categorical, cột nhãn `fraud_bool` và cột `month`). Bản xuất mặc định chỉ gồm tháng 0–5. Để tạo snapshot CT, dùng tệp Base đầy đủ tháng 0–7 như hướng dẫn ở phần Phân tập CT và huấn luyện lại bên dưới.
- Phân chia theo thời gian (`split_column: "month"`):
  - `train_months`: `[0, 1, 2, 3]` (fit `ColumnTransformer` + train MLP với `BCEWithLogitsLoss(pos_weight=...)`).
  - `validation_months`: `[4]` (early stopping theo `val_pr_auc` và tối ưu ngưỡng quyết định).
  - `test_months`: `[5]` (đánh giá cuối kỳ, gồm PR-AUC, ROC-AUC, F1, Recall@5% FPR và công bằng theo nhóm tuổi `customer_age >= 50`).
  - Tháng `6, 7`: giữ lại để kiểm thử dự đoán thô (*Run prediction test*), Data Drift và Continuous Training.
- Hỗ trợ 2 chiến lược chọn ngưỡng quyết định qua `threshold_strategy` trong `config.json`:
  - `"f1"` (mặc định): chọn ngưỡng tối đa hóa F1 trên tập validation.
  - `"fpr_5pct"`: chọn ngưỡng hữu hạn trên ROC của tập validation có Recall cao nhất và FPR thực tế không vượt `target_fpr` (mặc định `0.05`). Ngưỡng được lưu theo độ chính xác gốc. Job báo lỗi nếu không có ngưỡng phù hợp. Báo cáo ghi FPR đo được trên cả validation và test với ngưỡng đã chọn.

## Chạy trên nền tảng MLOps-PaaS

Tạo Training Job (hoặc mở Training Workspace), đưa các tệp sau vào **Input**, chọn `train.py` làm entry point và chọn Framework **PyTorch**:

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

`input_schema.json` khai báo `x-mlops-category-null-tokens` cho các cột category. Train và Serving cùng cắt khoảng trắng ở đầu và cuối chuỗi, coi chuỗi rỗng, `nan`, `none` và `null` là giá trị thiếu bất kể chữ hoa hay chữ thường, và giữ nguyên các category khác như `NA`.

```text
SM_MODEL_DIR/
  model.pt
SM_OUTPUT_DIR/
  preprocessor.skops
  input_schema.json
  label_mapping.json
  metrics.json
  params.json
  feature_importance.json
  model_insights.json
  training_report.json
```

## Kiểm thử luồng Transformer end-to-end

1. Trong **Project assignment** (hoặc **Upload Model**), chọn:
   - **Model artifact**: `model.pt` (Framework **PyTorch**, định dạng **Raw Model**)
   - **Transformer (optional)**: `preprocessor.skops` + `input_schema.json`
   - **Advanced artifacts (optional)**: `label_mapping.json`, `metrics.json` (chứa `best_threshold`), `params.json`, `model_insights.json`, `feature_importance.json`
   - **Requirements**: `requirements.txt`
2. Nhấn **Build** → hệ thống tự chạy dry-run kiểm tra tương thích `preprocessor.skops -> model.pt` trước khi đóng gói image.
3. **Register** → **Deploy** → chạy **Run prediction test** với dòng dữ liệu thô từ `training_data.csv` (có cả cột dạng chuỗi như `payment_type`, `employment_status`, `housing_status`, `source`, `device_os`): `deep-learning-serving` sẽ tự động đi qua `ServingTransformer` → `model.pt` → `sigmoid` + `best_threshold` + `label_mapping`.

## Kiểm thử local

```powershell
python -m pytest models/baf-mlp/training/tests/test_train.py -q
```

## Calibration & Prediction Contract v1

Bật `"calibration_enabled": true` trong `config.json` của Workspace. Với cấu hình
mặc định, model train trên tháng 0–3, tháng 4 được chia đều theo nhãn và seed cho
Validation và Calibration, còn tháng 5 dùng để báo cáo. Chính sách
`threshold_strategy` chọn ngưỡng trên xác suất đã hiệu chuẩn của Validation.

Trong Assign Training Output, chọn `model.pt`, `preprocessor.skops`,
`input_schema.json`, `label_mapping.json` và `calibration.json` từ cùng một job.
Cũng có thể upload bộ file này trong Model Preview với định dạng Raw Model. Sau
đó Build với requirements của model, gồm PyTorch, rồi Register và Deploy
Version mới. Metadata có Brier score trước và sau
hiệu chuẩn trong `training_report.json` và biểu đồ `calibration_reliability.png`.
## Phân tập CT và huấn luyện lại

Từ thư mục gốc repo, tạo và kiểm tra snapshot từ file Base có đủ tháng 0–7.
`baf_data.csv` là tên file Base dùng trong cấu trúc dữ liệu mẫu của repo.

```bash
python models/baf-mlp/scripts/prepare_baf_data.py --ct-splits --input-csv models/baf-mlp/data/baf_data.csv --output-dir local-snapshots
python models/dataset_snapshot.py verify local-snapshots/<snapshot-sha256>
```

Đưa `train.py`, `requirements.txt`, `config.json`, `feature_schema.json` từ
snapshot và bốn CSV dưới đây vào thư mục gốc Workspace. Thêm hoặc chỉnh các khóa sau trong `config.json`.

```json
{
  "train_csv": "initial_train.csv",
  "validation_csv": "validation.csv",
  "calibration_csv": "calibration.csv",
  "report_csv": "reference.csv"
}
```

Chế độ này nhận cột `Label`, tự bật calibration, và giữ lựa chọn ngưỡng
`threshold_strategy`. `reference.csv` cũng có thể dùng làm Reference Data
cho Evidently. Giữ Holdout và nhãn Replay ở ngoài Workspace.

Để chạy lại, chuẩn bị `released.csv` gồm ba cột `sample_id,pool,Label` từ
các mẫu Replay đã mở nhãn trong pool `train`, rồi chạy từ gốc repo.

```bash
python models/dataset_snapshot.py retrain local-snapshots/<snapshot-sha256> released.csv retrain.csv
```

Upload `retrain.csv` và thêm `"retrain_csv": "retrain.csv"` vào config.
Nếu chạy trực tiếp bằng CLI, có thể truyền `--retrain_csv retrain.csv --calibration_csv calibration.csv`.
Quy trình kiểm tra đầu vào và đóng gói vẫn chạy qua Training Runner khi dùng Workspace.
