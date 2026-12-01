# NIDS XGBoost training

Trainer cho CSV CICIDS2017 đã xử lý: **52 numeric features + cột Label**.
Không nhận trực tiếp CSV flow thô, không chạy preprocessing notebook, không tái
lập thực nghiệm drift của paper và không tự lấy dữ liệu từ Internet/S3.

## Chạy trên nền tảng

Tạo Training Job, đưa các file dưới đây vào Input, chọn `train.py` làm entry
point và chọn Framework **XGBoost**:

```text
Input/
├── train.py
├── requirements.txt
├── config.json
├── feature_schema.json
└── data/
    └── train_2_classes.csv
```

## CPU và GPU

`auto` dùng CUDA nếu `nvidia-smi` xác nhận đúng một GPU nhìn thấy trong container,
ngược lại dùng CPU khi không có công cụ/thiết bị. Probe lỗi, nhiều GPU hoặc CUDA
lỗi không âm thầm fallback CPU. `cuda` bắt buộc có GPU. Callback còn kiểm tra
thiết bị thực tế để bắt trường hợp XGBoost tự fallback. Không truyền UUID/card
index của host vào config; Docker/Kubernetes đã giới hạn GPU được cấp.

Dependency CUDA/driver phải phù hợp với wheel XGBoost 2.0.3. Kiểm tra được GPU
không bảo đảm model/batch/dataset vừa VRAM. Khi chạy CPU nên chọn No GPU để không
giữ GPU không dùng. Dataset lớn vẫn có thể hết RAM; script đọc CSV vào bộ nhớ.

## Tracking và output

- MLflow chỉ dùng `create_run` và `log_batch` đã có ở Control Plane. Endpoint
  `create_run` gắn vào job của capability hiện tại, không tạo Training Job mới.
  Không tạo experiment, autolog, registry hoặc upload model qua MLflow từ script.
- Chuỗi `train_logloss`/`validation_logloss` (hoặc `mlogloss`) có step bắt đầu 0;
  khác tên metrics cuối (`accuracy`, `f1_macro`, v.v.). Không phát `METRIC_JSON`.
- URI runtime có hậu tố `/api/2.0/mlflow` được bỏ hậu tố khi truyền cho SDK,
  vì SDK tự thêm prefix đó. Không sửa URI của platform hoặc ghi token ra log.
- Lỗi tracking đầu tiên có cảnh báo đã che chi tiết, tắt các lần gửi còn lại;
  JSON/model vẫn được xuất. Runner có luồng thu thập/upload riêng sau process.

```text
SM_MODEL_DIR/
  model.joblib
SM_OUTPUT_DIR/
  label_mapping.json
  input_schema.json
  training_report.json
  metrics.json
  params.json
  model_insights.json
  feature_importance.json
```

Xuất `model.joblib` thay vì Booster `.xgb` vì serving hiện tại cần `predict()`
trả **nhãn**, không phải xác suất. Đây vẫn là model XGBoost, chọn flavor
**XGBoost** khi Build. Model không pickle callback, tracking client hoặc code
của script. Trainer kiểm tra dự đoán và xác suất sau load lại; artifact chỉ
được công bố bởi runner sau process thành công và upload xác minh.

Chất lượng test: accuracy, precision/recall/F1 macro/weighted, ROC-AUC khi tính
được; binary còn có attack recall/benign FPR. Chỉ số không xác định được ghi
`null` và lý do trong report, không giả thành 0. Mean macro/weighted theo quy tắc
scikit-learn bỏ các thành phần không xác định; per-class report nêu rõ lớp nào
bị thiếu giá trị. Feature importance là **gain**, không phải diễn giải nhân quả.