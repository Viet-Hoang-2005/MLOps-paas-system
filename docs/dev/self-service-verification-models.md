# Kiểm chứng End-to-End trên 3 Mô hình (Self-Service Verification)

Tài liệu này tổng hợp thông số và quy trình kiểm chứng end-to-end cho **2 case study KLTN** (`Diabetes-Logreg`, `BAF-MLP`) và **mô hình thứ 3** (`HistGradientBoosting` trên UCI Bank Marketing — kế thừa từ `self-service-third-model.md`) nhằm chứng minh nền tảng MLOps PaaS tổng quát hóa được cho dữ liệu và mô hình mới mà không sửa mã nguồn nội bộ.

---

## 1. Tổng quan 3 bộ mô hình kiểm chứng

| Tiêu chí | Diabetes-Logreg | BAF-MLP | Bank Marketing HGB (Model thứ 3) |
| --- | --- | --- | --- |
| **Flavor & Thuật toán** | `sklearn` (`LogisticRegression`) | `pytorch` (`MLP` + `Transformer` tiền xử lý) | `sklearn` (`HistGradientBoostingClassifier` + `OneHotEncoder`) |
| **Miền dữ liệu** | Tái nhập viện tiểu đường (20 features) | Phát hiện gian lận tài khoản ngân hàng (raw tabular) | UCI Bank Marketing `bank-additional-full.csv` (19 features, bỏ `duration`) |
| **Chỉ số chính** | Balanced Accuracy (BA) | Average Precision (AP) | Balanced Accuracy / PR AUC (ROC AUC ~0,789 trên reference) |
| **Calibration** | Platt trên `decision_function` | Temperature / Platt trên logits | Platt trên `decision_function` (`decision_threshold = 0,135726`) |
| **Vị trí mã nguồn** | `models/diabetes-logreg/` | `models/baf-mlp/` | `models/bank-marketing-hgb/` |
| **Mục đích sử dụng** | Demo KLTN & kiểm chứng CPU nhanh | Demo KLTN, Transformer & GPU (`t4`/`a10g`) | Nghiệm thu tổng quát hóa Self-Service PaaS (P0–P5, R1–R5) |

---

## 2. Cấu trúc 4 tập dữ liệu huấn luyện (Case study Diabetes & BAF)

Khi tạo Training Workspace trên Web cho `Diabetes-Logreg` hoặc `BAF-MLP`, `config.json` ánh xạ 4 tập CSV cùng mục đích:

- `train_csv` (`initial_train.csv`): tập huấn luyện mô hình ban đầu.
- `validation_csv` (`validation.csv`): tập thẩm định siêu tham số và chọn ngưỡng quyết định (`decision_threshold`).
- `calibration_csv` (`calibration.csv`): tập hiệu chuẩn xác suất đầu ra (`calibration.json`).
- `report_csv` (`reference.csv`): tập đối chiếu sinh báo cáo huấn luyện và làm `reference_data` cho Data Drift & CT Baseline.

Khi chạy **CT Retraining**, nền tảng giữ nguyên `train.py`, `config.json`, `validation.csv`, `calibration.csv`, `reference.csv` từ Workspace snapshot đã đóng băng trong `TrainingRecipe`, chỉ ghép thêm các mẫu mới có nhãn vào `retrain_csv` (tổng hợp từ `initial_train` + nhãn `train` đã được cấp hợp lệ).

---

## 3. Chi tiết Model thứ 3: Bank Marketing HGB (`models/bank-marketing-hgb/`)

### 3.1. Dữ liệu & Chuẩn bị
- **Nguồn:** UCI Bank Marketing (`bank-additional-full.csv`, 41.188 dòng, 21 cột, CC BY 4.0, DOI `10.24432/C5K306`).
- **Tải và kiểm SHA-256:**
  ```powershell
  python models/bank-marketing-hgb/scripts/fetch_bank_marketing.py
  python models/bank-marketing-hgb/scripts/prepare_bank_marketing.py
  ```
  Xuất ra `data/third-model/bank-marketing/prepared/{train,validation,calibration,reference,historical_holdout,replay}.csv` + `manifest.json` (băm xác định `stable_hash(445, "split", str(row_index)) % 100`: `16.579 / 4.064 / 4.203 / 4.141 / 4.081 / 8.120` dòng).
- **Quy tắc thứ tự:** Chỉ số dòng 0-based là `sample_id` và thứ tự sự kiện (`event_time.mode = row_order`). Tỷ lệ dương tăng tự nhiên từ `2,8%` (đầu tệp) lên `45,9%` (cuối tệp) → tạo dịch chuyển tự nhiên mà không cần chèn nhiễu nhân tạo.
- **Lưu ý bảo mật Pickle:** `HistGradientBoostingClassifier(categorical_features=...)` pickle `functools.partial` (bị `services/model-packager/src/security.py` chặn). Trainer dùng `OneHotEncoder(handle_unknown="ignore", sparse_output=False)` để giữ allowlist an toàn tuyệt đối.
- **Lưu ý khoa học:** Split băm nội suy chỉ dùng cho **nghiệm thu nền tảng PaaS**, không dùng để so sánh với kết quả nghiên cứu KLTN.

### 3.2. Huấn luyện lại & Kiểm thử tự động trên Docker
```bash
# 1. Train lại trong image model-packager (đúng phiên bản sklearn 1.7.2)
W=data/third-model/bank-marketing/workspace; mkdir -p $W/input $W/model $W/out $W/work
cp models/bank-marketing-hgb/training/{train.py,config.json,feature_schema.json} $W/input/
cp data/third-model/bank-marketing/prepared/{train,validation,calibration,reference}.csv $W/input/
MSYS_NO_PATHCONV=1 docker run --rm --entrypoint python -v "$PWD/$W/input:/input:ro" -v "$PWD/$W/model:/model" \
  -v "$PWD/$W/out:/out" -v "$PWD/$W/work:/work" -e SM_CHANNEL_TRAIN=/input -e SM_MODEL_DIR=/model \
  -e SM_OUTPUT_DIR=/out -e MLOPS_WORK_DIR=/work mlops-paas-model-packager /input/train.py

# 2. Chạy E2E API trên Docker local (tạo Project tên bất kỳ -> Build -> Register -> Deploy -> Predict -> Delete)
python models/bank-marketing-hgb/scripts/e2e_docker.py --email <user> --password-file <file> --name "<tên tùy ý>"
```
- **Điểm kỳ vọng:** `models/bank-marketing-hgb/fixtures/expected_scores.json` (9 hàng đối chiếu, sai số xác suất `< 1e-9` trên cả route Version và Champion alias).
- **Unit tests:** `python -m pytest models/bank-marketing-hgb` (26 pass local / 27 pass trong image `model-packager` gồm quét pickle).

---

## 4. Quy trình Nghiệm thu Hai tài khoản độc lập trên K3s Production

Thực hiện chỉ bằng trình duyệt tại `https://mlops-nids-nt114.id.vn` với 2 tài khoản mới **A** và **B** (tự động nhận nhóm `self-service`):

1. **Deploy Champion:** A và B mỗi người tạo 1 Project riêng, train/upload model (`Diabetes-Logreg`, `BAF-MLP` hoặc `Bank Marketing HGB`), Build → Register → Deploy Champion.
2. **Setup & Dataset:** Mở **Continuous Training → Configuration**, xác minh **Setup** đủ 6 yêu cầu (`Ready`), upload Dataset CSV, ánh xạ cột và chờ `ready`.
3. **Policy & Baseline:** Tạo bản nháp Policy B4 (hoặc từ RQ1 Template), gắn Dataset + `TrainingRecipe` (chạy Validate / Dry-run), Publish và tính **Baseline**.
4. **Replay & Matrix:** Chạy **Single Replay** (`record_only` và `candidate_only`) hoặc **Experiment Matrix**, kiểm tra quyết định `HOLD`/`RETRAIN`, xác nhận không đẩy dữ liệu thử vào monitoring live.
5. **Candidate, Gate & Rollback:** Với phiên có `RETRAIN`, theo dõi `Training → Build → Staging → Evaluation Gate`. Tài khoản A duyệt chuyển traffic (`applied`), tài khoản B kiểm chứng từ chối hoặc **Manual Rollback** (`rolled_back`).
6. **Live CT & Labeling Inbox:** Bật Live CT, gửi predict thật vào Champion, kiểm tra nhãn chờ trên **Operations → Labeling Inbox** và gán nhãn bằng tay hoặc Upload CSV Feedback.
7. **Cô lập & Dọn dẹp:** Xác nhận A truy cập UUID Project/Dataset/Replay/Report của B nhận `404`; xuất báo cáo JSON/CSV; cuối cùng xóa cả 2 Project và đối soát không còn tài nguyên mồ côi trên DB, S3, Harbor, K8s.
