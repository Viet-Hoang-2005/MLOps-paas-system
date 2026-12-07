# Continuous Training dưới ngân sách gán nhãn hạn chế

Tài liệu này là bản tóm tắt định hướng và hiện trạng nền tảng MLOps PaaS cho Khóa luận tốt nghiệp (KLTN). Để xem chi tiết từng bước cài đặt, schema, bảng quyết định và tiêu chí nghiệm thu, xem [Lộ trình triển khai chi tiết](mlops-paas-implementation-roadmap.md).

- **Tài liệu đối chiếu gốc:** [Đề cương KLTN](../../graduate/target/references/DeCuongKLTN_HoangTNV_ThaiBN.pdf) · [Tổng quan phát triển hệ thống](../../graduate/target/summary/System_Development_Summary.pdf)
- **Mốc hoàn thành trong đề cương:** **25/12/2026**

---

## 1. Bài toán, Câu hỏi nghiên cứu & Phạm vi

Trong vận hành mô hình ML thực tế, **Drift** là sự thay đổi phân phối đầu vào/dự đoán, còn **Degradation** là sự suy giảm chất lượng thực tế đo bằng nhãn thật. Vì nhãn thật (ground truth) thường đến trễ và tốn chi phí gán nhãn, hệ thống không thể mở nhãn toàn bộ mà phải quyết định **khi nào cần mở nhãn kiểm chứng**, **khi nào giữ Champion**, và **khi nào retrain** dưới một **ngân sách nhãn hữu hạn** (chia theo pool: `verify`, `train`, `gate`).

### Hai câu hỏi nghiên cứu (Research Questions)

1. **RQ1 — Chất lượng và chi phí nhãn:**
   Với cùng hạn mức nhãn và quy trình tái huấn luyện, chính sách **B4** (audit định kỳ + kiểm chứng hai lượt bằng nhãn thật) phát hiện suy giảm và phục hồi chất lượng tốt hơn các đối chứng (`B0–B3`, đối chiếu `B5` oracle) như thế nào?
   - *Chỉ số đo:* Tỷ lệ bỏ sót suy giảm (missed degradation), số lần retrain không cần thiết (false trigger), tổng số nhãn đã mở theo từng pool (`verify`/`train`/`gate`), thời gian phục hồi chất lượng.
2. **RQ2 — Độ tin cậy và phục hồi hệ thống:**
   Khi worker, workflow, callback hoặc storage gặp lỗi, vòng lặp Continuous Training (CT) có giữ đúng quota, tránh tạo job trùng và bảo vệ Champion đang phục vụ hay không?
   - *Chỉ số đo:* Thời gian phục hồi trung vị/p95 (**MTTR** — từ khi thành phần lỗi hoạt động lại đến khi luồng CT tiếp tục hoặc kết thúc có kiểm soát), số vi phạm budget (`0`), số job logic trùng (`0`), số lần chuyển sai Champion (`0`).
   - *Môi trường nghiệm thu:* Cụm **AWS/K3s** với **Argo Workflows** và **Kubeflow Trainer**.

### Phạm vi đề tài

- **Trong phạm vi:** Bài toán phân loại nhị phân trên dữ liệu bảng (`BAF-MLP` và `Diabetes-Logreg`); vòng lặp khép kín từ Inference → Evidence → Drift/Estimator → Verification → Budget Ledger → Retrain → Build → Evaluation Gate → Cutover/Rollback.
- **Ngoài phạm vi:** LLM, incremental/online learning, pseudo-labeling, tối ưu siêu tham số động (dynamic HPO), huấn luyện đa GPU, HA đa vùng (multi-region), và fairness như một RQ độc lập.

---

## 2. Kiến trúc mục tiêu

```mermaid
flowchart TD
    P["Serving / Replay"] --> E["Evidence Window (theo observed_at)"]
    E --> Q["Evidently Drift + CBPE (chính) / ATC (đối chứng)"]
    Q --> B["Policy B4: Audit + Verification 2 lượt"]
    B <-->|"Reserve / Commit / Release nhãn"| L["Budget Ledger (verify, train, gate)"]
    B -->|"RETRAIN"| T["DatasetSnapshot → TrainingJob → BuildKit + Skopeo → Candidate"]
    L -->|"Nhãn pool gate"| G["Evaluation Gate Runner (HTTP Staging vs Champion)"]
    T --> G
    G -->|"Đạt gate & khớp Expected Champion"| C["Cutover: verifying_cutover (giữ previous_deployment)"]
    G -->|"Fail hoặc HOLD"| H["Giữ Champion hiện tại"]
    C -->|"Smoke/probe sau cutover lỗi"| R["Rollback → rolled_back"]
    C -->|"Cửa sổ kiểm chứng đạt"| A["Hoàn tất → applied"]
```

### Bốn trụ cột kỹ thuật

1. **Prediction & Evidence:**
   - Serving (`deep-learning-serving`, `machine-learning-serving`) nạp `calibration.json` để hiệu chuẩn xác suất và áp dụng `decision_threshold`.
   - Model Server phát sự kiện dự đoán (`PredictionEvent` v1) qua **Redpanda**; Consumer lưu vào PostgreSQL (`PredictionRecord`); Control Plane gom thành **Evidence Window** và chốt **DatasetSnapshot** bất biến kèm SHA-256 checksum.
2. **Verification & Policy (B4):**
   - **Evidently** phát hiện input/prediction drift; **CBPE** làm estimator chính ước lượng tỷ lệ lỗi (kèm **ATC** làm đối chứng).
   - **B4** kết hợp audit định kỳ mỗi `k` cửa sổ và kiểm chứng tối đa 2 lượt bằng nhãn thật, dùng khoảng tin cậy **Newcombe–Wilson** cho hiệu tỷ lệ lỗi $(e_t - e_{\text{ref}})$ tại `decision_threshold` hiện hành. Kết quả trả về một trong 4 quyết định: `KEEP`, `REQUEST_LABELS`, `HOLD`, hoặc `RETRAIN`.
3. **Điều phối & Bảo vệ Champion:**
   - Control Plane (`apps/ct`) quản lý toàn bộ state machine, quota/ledger, `CTOutboxEvent` (Transactional Outbox) và lineage.
   - Local phát triển bằng **Docker Compose/MinIO**; Production nghiệm thu trên **AWS/K3s** với **Argo Workflows** (**BuildKit Rootless + Skopeo** cho build/push image, **Kubeflow Trainer** cho training).
   - **EvaluationGate** chạy qua runner độc lập (Docker container trên local / Argo Pod trên K3s), gọi HTTP song song tới Staging Candidate và Expected Champion trên `gate_snapshot` + `historical holdout`.
   - Cutover chuyển qua trạng thái `verifying_cutover`, giữ `previous_deployment` trong một cửa sổ kiểm chứng và tự động `rolled_back` nếu Candidate gặp sự cố.
4. **Thực nghiệm & Quan sát (Observability):**
   - **Replay Engine** che ground truth, mô phỏng độ trễ nhãn và cấp nhãn theo quota, dùng chung module estimator/verification/policy với Control Plane.
   - **Prometheus & Grafana** theo dõi trực tiếp `budget_remaining`, `maintenance_run_state` và `mttr_seconds`.

---

## 3. Hai Case Study thực nghiệm

Cả hai case đều chạy đủ ma trận chính **`S0–S5 × B0–B5`**; riêng `BAF-MLP` chạy thêm ablation (bỏ audit, bỏ lượt verification thứ 2, khảo sát độ nhạy quota). `NIDS/CICIDS2017` (multiclass) giữ nguyên để kiểm thử nền tảng ngoài phạm vi CT.

| Tiêu chí | **BAF-MLP** (Case chính) | **Diabetes-Logreg** (Case phụ — chuyển miền) |
| --- | --- | --- |
| **Mô hình & Đặc thù** | PyTorch MLP; bài toán phát hiện gian lận (fraud hiếm), có sẵn thứ tự thời gian theo `month` | Scikit-learn Logistic Regression (`class_weight="balanced"` lúc train); kiểm chứng tính tổng quát trên dữ liệu y tế |
| **Chia tập dữ liệu** | Theo thời gian: `0–3` (Initial Train), `4` (Validation + Calibration), `5` (Reference + Historical Holdout), `6–7` (Replay) | Chia 4 cụm tách biệt hoàn toàn theo **`patient_nbr`** (mỗi bệnh nhân chỉ nằm ở đúng 1 tập) |
| **Hiệu chuẩn xác suất** | **Temperature Scaling** trên logit thô, lưu vào `calibration.json` | **Platt Scaling** trên tập `calibration` để đưa xác suất về đúng base-rate thật, lưu vào `calibration.json` |
| **Metric chính tại Gate** | **Average Precision (PR-AUC)** | **Balanced Accuracy** |
| **Metric theo dõi thêm** | Recall, FNR, FPR, Brier score, số nhãn fraud thu được | ROC-AUC, Recall, FNR, Brier score, phân tích subgroup |

---

## 4. Các quyết định kỹ thuật đã chốt (Architectural Lock-in)

Bảng dưới đây tổng hợp 6 điểm chốt bắt buộc tuân thủ khi triển khai:

| Hạng mục | Quyết định đã chốt |
| --- | --- |
| **1. Calibration & Đóng gói** | Lưu bộ hiệu chuẩn vào **`calibration.json`** (chỉ chứa tham số số học + `calibration_version`, không nhúng custom class vào `.pt`/`.skops`). Serving thực hiện hậu xử lý: Temperature Scaling (`BAF-MLP`) và Platt Scaling (`Diabetes-Logreg`). |
| **2. Công thức Verification (`B4`)** | Dùng khoảng tin cậy **Newcombe–Wilson** `[L, U]` cho hiệu tỷ lệ lỗi $(e_t - e_{\text{ref}})$ tại `decision_threshold` đang phục vụ. Áp dụng ngưỡng `min_positive_labels` cho BAF (tránh kết luận `KEEP` mù khi lớp dương quá ít) và ngưỡng bất đồng estimator $\|\hat{e}_{\text{CBPE}} - \hat{e}_{\text{label}}\| > \tau_{\text{disagree}}$. |
| **3. Contract Event & Schema `apps/ct`** | Bổ sung truyền và lưu đủ `positive_class_probability`, `decision_threshold`, `calibration_version`, `class_mapping` (fallback `null`/`{}` cho model ngoài CT như NIDS). Tạo migration `apps/ct` thêm `CTOutboxEvent`, trường `previous_deployment`, và hai trạng thái `verifying_cutover`, `rolled_back` trên `MaintenanceRun`. |
| **4. Interface `train.py` & `EvaluationGate`** | Cập nhật `train.py` của cả hai model nhận thêm `--retrain_csv` và `--calibration_csv` (`raw features + Label`) để dùng chung 1 script cho train đầu và CT retrain. `EvaluationGate` chạy qua runner độc lập (container/Argo Pod) chấm HTTP song song Staging Candidate và Champion. |
| **5. Quy ước dữ liệu Kịch bản `S0–S5`** | **BAF:** `S0` (`month 6`), `S1` (`Variant I/II`), `S2` (`Variant III/IV/V` + xen kẽ lặp lại), `S3` (concept/calibration shift cục bộ), `S4` (feedback lệch theo `customer_age`/`payment_type`), `S5` (`S2` + trễ nhãn + quota chặt + biến thể không feedback). **Diabetes:** 4-way split theo `patient_nbr` + shift theo `age`/`admission_source_id`/`medical_specialty` và `P(Y\|X)`. |
| **6. Observability & Build** | Theo dõi 3 metric chính trên Prometheus/Grafana (`budget_remaining`, `maintenance_run_state`, `mttr_seconds`). Argo Build Workflow dùng **BuildKit Rootless + Skopeo** (đã thay Kaniko). |

---

## 5. Hiện trạng nền tảng & Danh sách việc cần làm

| Thành phần | Đã có trong repo | Việc cần làm tiếp |
| --- | --- | --- |
| **1. Models & Serving** (`models/`, `services/model-server/`, `services/*-serving/`) | - [BAF trainer](../../models/baf-mlp/training/train.py) & [Diabetes trainer](../../models/diabetes-logreg/training/train.py) đã chạy Training → Build → Deploy → Predict trên Docker Compose.<br>- Argo Build Workflow đã chuyển sang BuildKit Rootless + Skopeo. | - Xuất và nạp `calibration.json` trong `train.py` và serving.<br>- Thêm tham số `retrain_csv` + `calibration_csv` vào `train.py`.<br>- Kiểm tra parity xác suất `< 1e-5` giữa script gốc và HTTP API. |
| **2. Telemetry & Consumer** (`services/model-server/`, `services/consumer/`) | - [PredictionRecord](../../services/control-plane/src/apps/production/models.py) đã có cột cho xác suất lớp dương, threshold, class mapping, calibration version.<br>- [Consumer](../../services/consumer/src/database.py) đang ghi `{}` / `""` mặc định cho một số trường CT.<br>- Đã có `DriftRun` và outbox cho automatic drift. | - Model Server phát đủ 4 trường CT mới vào Redpanda.<br>- Consumer parse và lưu đầy đủ vào `PredictionRecord` (giữ idempotency theo `prediction_id` và fallback `null`/`{}` cho model ngoài CT). |
| **3. Control Plane CT** (`services/control-plane/src/apps/ct/`) | - Đã có 13 model DB, migration nền và test ràng buộc ([CT models](../../services/control-plane/src/apps/ct/models/__init__.py), [Model tests](../../services/control-plane/src/apps/ct/tests/test_models.py)). | - Thêm migration cho `CTOutboxEvent`, `previous_deployment`, `verifying_cutover`, `rolled_back`.<br>- Implement Evidence Window & Snapshot SHA-256.<br>- Implement Budget Ledger (Reserve/Commit/Release + Idempotency).<br>- Implement CBPE/ATC, Newcombe–Wilson & Policy B4.<br>- Implement `EvaluationGate` runner và luồng Cutover/Rollback. |
| **4. Replay, Benchmark & AWS/K3s** (`k8s/`, `replay/`) | - Đã có script chuẩn bị dữ liệu (`prepare_baf_data.py`, `prepare_diabetes_data.py`), Docker Compose/MinIO, và [Argo training workflow](../../k8s/argo/workflows/training/workflow.yaml).<br>- Cụm AWS/K3s đang tạm dọn để phát triển local. | - Xây Replay Engine (`S0–S5 × B0–B5`) dùng chung logic policy/estimator.<br>- Chạy Pilot khóa tham số, sau đó chạy Benchmark RQ1.<br>- Dựng lại AWS/K3s, thêm Prometheus/Grafana CT panels, chạy Argo EvaluationGate Pod, thực hiện Fault Injection và đo MTTR (RQ2). |
