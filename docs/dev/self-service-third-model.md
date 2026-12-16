# Model thứ ba: HistGradientBoosting trên Bank Marketing, chứng minh end to end trên Docker

Tài liệu cho các lane sau (datasets, scoring, Replay, acceptance tests) dùng lại. Hợp đồng gốc ở [ct-replay-self-service-p0-contracts.md](ct-replay-self-service-p0-contracts.md) §3. Mọi đường dẫn tính từ gốc repo.

## 1. Kết luận ngắn

- Artifact `models/bank-marketing-hgb/artifacts/` đi qua đường hiện có **không sửa nền tảng**: tạo Project, upload, preview, build, register Version, deploy, predict trên route Version và alias Champion. Điểm số khớp `fixtures/expected_scores.json` đến 1e-9.
- Một chỗ chặn duy nhất, đã xử lý ở trainer: `HistGradientBoostingClassifier(categorical_features=...)` pickle một `functools.partial`, bị allowlist của `services/model-packager/src/security.py` từ chối (`reference to disallowed module 'functools'`). Trainer dùng `OneHotEncoder` thay cho cột phân loại gốc của HGB nên pickle chỉ chứa lớp `sklearn.*`. **Không nới allowlist**: `partial` bọc được callable bất kỳ.
- Tên Project tùy ý không chặn gì. Tên chỉ là cột DB, duy nhất theo (chủ sở hữu, đang hoạt động); build, image, deployment và route đều dùng UUID. Đã chạy cả chuỗi với tên `../"Q" 'x' <b>hi</b> 🚀 \ ${HOME} %s 銀行 Ngân hàng`.
- Không cần đổi hợp đồng P0. Có hai điểm nên xác nhận ở §7.

## 2. Dữ liệu

| Mục | Giá trị |
| --- | --- |
| Nguồn | UCI Bank Marketing, `bank-additional-full.csv`, https://archive.ics.uci.edu/dataset/222/bank+marketing |
| Giấy phép | CC BY 4.0. Trích dẫn: Moro, Rita, Cortez (2014), DOI 10.24432/C5K306 |
| SHA-256 | zip `e0bf5f5d…efbeb4`, zip lồng `a607b5ed…d65cd`, CSV `74adfc57…afb4d8` (đầy đủ trong `models/bank-marketing-hgb/data-source.json`) |
| Tải | `python models/bank-marketing-hgb/scripts/fetch_bank_marketing.py` → `data/third-model/bank-marketing/bank-additional-full.csv` (gitignored) |
| Nhãn | `y`, dương = `yes`. 4.640 / 41.188 dòng dương |
| Bỏ cột | `duration` (chỉ biết sau cuộc gọi). Còn 19 đặc trưng: 9 số, 10 phân loại (`feature_schema.json`) |
| Quy tắc thứ tự | Tệp không có năm, chỉ có `month` và `day_of_week`. UCI ghi tệp theo thứ tự ngày (05/2008 đến 11/2010), nên **chỉ số dòng 0-based là `sample_id` và thứ tự sự kiện**. Không suy năm từ tháng. |
| Chia tập | `stable_hash(445, "split", str(row_index)) % 100` (`ct_statistics.stable_hash`): train 0–40, validation 40–50, calibration 50–60, reference 60–70, historical_holdout 70–80, replay 80–100. Kết quả 16.579 / 4.064 / 4.203 / 4.141 / 4.081 / 8.120 dòng, khớp P0 |
| Tạo partition | `python models/bank-marketing-hgb/scripts/prepare_bank_marketing.py` → `data/third-model/bank-marketing/prepared/{train,validation,calibration,reference,historical_holdout,replay}.csv` + `manifest.json`. CSV dấu phẩy, 19 đặc trưng + `y`; holdout và replay có thêm cột đầu `row_id` |

Khóa băm là **chuỗi** `"0"`, `"1"`, … (số nguyên cho kết quả khác). Dùng khóa 1-based chỉ đổi đúng một dòng, nhưng lane datasets phải chọn một quy ước cho `sample_id.mode = row_number` và ghi lại.

Split băm này được chấp nhận để chứng minh nền tảng phục vụ được model và dữ liệu mới. Split trộn các giai đoạn kinh tế trong tệp, nên chỉ dùng kết quả cho nghiệm thu nền tảng và không so sánh với kết quả khóa luận.

## 3. Model

| Mục | Giá trị |
| --- | --- |
| Trainer | `models/bank-marketing-hgb/training/{train.py,config.json,feature_schema.json,requirements.txt}`. Cùng hợp đồng runner với Diabetes: `SM_CHANNEL_TRAIN`, `SM_MODEL_DIR`, `SM_OUTPUT_DIR`, `MLOPS_WORK_DIR`, tùy chọn `--retrain_csv`, `--calibration_csv` |
| Pipeline | `ColumnTransformer(số: passthrough, phân loại: OneHotEncoder(handle_unknown="ignore", sparse_output=False))` rồi `HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=40, class_weight="balanced", early_stopping=False, random_state=445)`. Khớp `recipe.bank-marketing-hgb.json` |
| Môi trường | `requirements.txt` ghim scikit-learn 1.7.2, pandas 2.2.1, numpy 1.26.4: đúng bản của `machine-learning-serving`. Train trong image `mlops-paas-model-packager` để pickle tương thích |
| Lớp | `classes_ == [0, 1]`; `label_mapping.json` = `{"0": "Not subscribed", "1": "Subscribed"}` |
| Calibration | Platt trên `decision_function`: `slope=1.01698`, `intercept=-1.92287`, `decision_threshold=0.135726` (cân bằng TPR−FPR trên validation). `calibration_version` = `v1-52da5f66…b551b6f8`, kiểm bởi `check_calibration_version` |
| Chỉ số (reference) | ROC AUC 0,789; PR AUC 0,421; balanced accuracy 0,746; Brier 0,0784 (trước calibration 0,1494, vì `class_weight="balanced"`) |
| Tệp artifact | `model.joblib` (SHA-256 `6c09844e…2add4a`), `calibration.json`, `label_mapping.json`, `input_schema.json`, `metrics.json`, `params.json`, `model_insights.json`, `training_report.json` |

Lệnh train lại (chạy được cục bộ; nhớ giới hạn luồng OpenMP, trainer đã đặt `OMP_NUM_THREADS=4` nếu chưa có, vì HGB quay mọi lõi của máy dùng chung và chậm hàng chục lần):

```bash
W=data/third-model/bank-marketing/workspace; mkdir -p $W/input $W/model $W/out $W/work
cp models/bank-marketing-hgb/training/{train.py,config.json,feature_schema.json} $W/input/
cp data/third-model/bank-marketing/prepared/{train,validation,calibration,reference}.csv $W/input/
MSYS_NO_PATHCONV=1 docker run --rm --entrypoint python -v "$PWD/$W/input:/input:ro" -v "$PWD/$W/model:/model" \
  -v "$PWD/$W/out:/out" -v "$PWD/$W/work:/work" -e SM_CHANNEL_TRAIN=/input -e SM_MODEL_DIR=/model \
  -e SM_OUTPUT_DIR=/out -e MLOPS_WORK_DIR=/work mlops-paas-model-packager /input/train.py
```

Train lại sinh `calibration_version` mới; chạy tiếp `scripts/make_fixture.py` (lệnh trong docstring) để làm mới fixture.

## 4. Fixture và điểm kỳ vọng

- `fixtures/bank-additional-sample.csv`: mẫu **raw** đúng định dạng UCI (dấu `;`, có `duration`, CRLF), 111 dòng gồm header, mỗi dòng thứ 400 và các dòng được chấm. `.gitignore` có ngoại lệ cho thư mục này.
- `fixtures/expected_scores.json`: `calibration_version`, `decision_threshold`, `class_mapping` và 9 hàng, mỗi hàng có `features`, `decision_score`, `positive_class_probability`, `label`. 7 hàng thật theo phân vị xác suất (`row_id` = chỉ số dòng 0-based trong CSV đầy đủ), xác suất từ 0,0006 đến 0,888. 2 hàng tổng hợp (`row_id: null`) ở hai đầu điểm số: 0,9216 và 0,0002. Không dòng nào trong dữ liệu thật vượt 0,92, nên **không có hàng ≥ 0,99**; tính ổn định số ở logit lớn do `calibrated_prediction` và `model-packager/tests/test_calibration.py` đảm nhiệm.

## 5. Bằng chứng trên Docker (15/12/2026)

Stack dùng chung `encantado` (control-plane khởi động lại bằng `docker start`; không dựng stack thứ hai, không đụng service khác). Chạy `scripts/e2e_docker.py`, chỉ qua API công khai:

```bash
python models/bank-marketing-hgb/scripts/e2e_docker.py --email <user> --password-file <file> --name "<tên tùy ý>"
# thêm --origin nếu không dùng http://localhost:5173 (CSRF của /api/auth/token/ cần Origin trong CORS_ALLOWED_ORIGINS)
```

Chuỗi: `POST /api/auth/token/` → `POST /api/projects/preview/upload-urls/` → PUT lên MinIO (presigned) → `POST /api/projects/` → `POST /api/projects/{id}/builds/` → `POST /api/builds/{id}/register/` → `POST /api/deployments/` → predict ở `/model-versions/{version_id}/predict` và `/projects/{id}/champion/predict`. Kết quả: build `ready`, Version 1 đăng ký, deployment `succeeded`, 9 hàng × 2 route đều khớp xác suất đến 1e-9, cùng nhãn, `class_mapping`, `decision_threshold` và `calibration_version`. Sau đó xóa Project qua `DELETE`, container `deploy-*` của Project biến mất.

Lưu ý cho test sau: **build `ready` chưa có Version**; phải gọi `register` rồi chờ `registration_status = registered` mới deploy được. Mỗi lần gọi lại `POST /builds/` trên cùng Project tạo thêm Version.

## 6. Test

| Lệnh | Kết quả |
| --- | --- |
| `python -m pytest models/bank-marketing-hgb` | 26 pass, 1 skip cục bộ (quét pickle cần joblib 1.3.2) |
| Trong image `mlops-paas-model-packager` (`pip install pytest`, mount repo) | 27 pass, gồm quét pickle bằng `security.validate_pickle_file` |
| `model-packager` `test_calibration.py`, `test_security.py`, `test_cli.py` | 111 pass |
| `machine-learning-serving` `tests` | 43 pass |
| `models/diabetes-logreg/training/tests` (đường calibration Diabetes) | 24 pass |

## 7. Điều lane sau cần biết

- **Hợp đồng P0**: không cần đổi cho model này. Bản nháp P0 dùng Random Forest với `predict_proba_logit` chỉ cần khi thêm estimator không có `decision_function`; HGB đi đường Platt hiện tại.
- Tên cột có dấu chấm (`emp.var.rate`, `cons.price.idx`, …) chạy được trong `input_schema.json` và payload `features`. Lane datasets cần giữ nguyên tên này khi chuẩn hóa tiêu đề.
- Trainer chấp nhận CSV phân tách bằng `,` hoặc `;` (dò từ dòng đầu). `recipe` đặt `retrain.csv` cho `retrain_csv` và `reference.csv` cho `report_csv`, trùng `config.json`.
- Người dùng thử `m0-third-model@example.test` tạo trong DB dùng chung của stack `encantado`; mật khẩu ở `data/third-model/m0/` (gitignored), không in ra.
- Bất kỳ model sklearn nào dùng `categorical_features` của HGB, `functools.partial`, hay lớp ngoài allowlist đều bị quét pickle từ chối. Thông báo lỗi hiện lộ ở trạng thái build, nhưng không có gợi ý sửa; FE lane có thể cân nhắc hiển thị.
