# Lộ trình triển khai Continuous Training (KLTN)

Tài liệu này theo dõi **toàn bộ tiến độ đã hoàn thành** và **kế hoạch triển khai tiếp theo** cho đề tài Khóa luận tốt nghiệp: *Continuous Training thích ứng với Data Drift dưới ngân sách gán nhãn hạn chế*, đối chiếu trực tiếp với [Tổng quan hướng đi khóa luận](../../graduate/topic/summary/System_Development_Summary.tex).

- **Cập nhật tiến độ:** 13/12/2026
- **Mốc hoàn thành trong đề cương:** **25/12/2026**
- **Môi trường phát triển:** Docker Compose + MinIO + Redpanda + PostgreSQL
- **Môi trường nghiệm thu RQ2** gồm AWS/K3s, Argo Workflows với Kaniko và Skopeo, Kubeflow Trainer và Prometheus/Grafana.
- **Tài liệu đối chiếu:**
  - [Tổng quan mục tiêu & các điểm chốt kiến trúc](mlops-paas-overview-and-progress.md)
  - [Đề cương KLTN (PDF)](../../graduate/topic/references/DeCuongKLTN_HoangTNV_ThaiBN.pdf)
  - [Tổng quan hướng đi khóa luận (`System_Development_Summary.tex`)](../../graduate/topic/summary/System_Development_Summary.tex) · [PDF](../../graduate/topic/summary/System_Development_Summary.pdf)
  - [Hướng dẫn vận hành CT Core & K3s Production](../dev/control-plane-ct-core.md)
  - [Hướng dẫn Pilot & Replay Engine RQ1](../../replay/README.md)

---

## Tổng quan tiến độ (đối chiếu 4 giai đoạn KLTN)

```mermaid
flowchart LR
    P1["Giai đoạn 1 ✅<br/>Contract, Calibration & Pilot"] --> P2A["Giai đoạn 2A ✅<br/>Replay Engine RQ1"]
    P1 --> P2B["Giai đoạn 2B ✅<br/>Control Plane CT Core"]
    P2A --> P3["Giai đoạn 3 ✅<br/>Policy B4, Gate, K3s Wiring & CT UI"]
    P2B --> P3
    P3 --> P4A["Giai đoạn 4A 🚧<br/>Benchmark RQ1 (B0-B5)"]
    P3 --> P4B["Giai đoạn 4B 🚧<br/>Observability, AWS/K3s & Fault Injection RQ2"]
    P4A --> P4C["Giai đoạn 4C ⏳<br/>Tổng hợp số liệu, Báo cáo & Demo"]
    P4B --> P4C
```

| Giai đoạn | Mốc đề cương | Trạng thái | Thành quả đã có trong codebase | Việc còn lại / Chuyển tiếp |
| --- | --- | --- | --- | --- |
| **GĐ1** — Contract, Calibration, Data Split & Pilot | 07/09 – 04/10 | **Hoàn thành** | `calibration.json` (Temperature & Platt Scaling), `PredictionEvent` v1 + Consumer idempotency, 4-way split + SHA-256 `DatasetSnapshot`, chuẩn hóa `train.py`, Pilot config lock v2 (`replay/pilot-config.lock.json`). | Xuất & lưu trữ ảnh/bảng calibration reliability và log telemetry E2E vào thư mục bằng chứng báo cáo. |
| **GĐ2 (2A & 2B)** — Replay Engine & Control Plane CT Core | 05/10 – 01/11 | **Hoàn thành** | **2A:** `replay/rq1/` (`S0–S5 × B0–B5` + ATC + ablation), Evaluator tách private/public, nghiệm thu 630 ô fixture & Pilot seed `1701`.<br>**2B:** `apps/ct/` (Evidence Window + SHA-256 snapshot, `ct_statistics.py` dùng chung, Evidently runner, LabelRequest/Feedback/Evaluator token, Budget Ledger nguyên tử + test 20 concurrent Postgres reservations). | Xử lý các ô `BLOCKED` của `S1/S2/S5` trên Pilot trước khi mở khóa Benchmark chính thức (chuyển sang đầu GĐ4A). |
| **GĐ3** — Policy B4, Điều phối Pipeline, Gate, K3s Wiring & CT UI | 02/11 – 29/11 | **Hoàn thành** | Policy B4 (Newcombe–Wilson, `min_positive_labels`, `τ_disagree`), Outbox + Reconciler + `MaintenanceRun` (`verifying_cutover`/`rolled_back`/`applied`/`superseded`), `services/evaluation-gate/runner.py`, Local E2E (`applied` & `rolled_back`), K3s Production wiring + Argo `evaluation-gate` WorkflowTemplate (`50a7c0dd`), CT Dashboard UI (`web/src/features/ct/`, PR #126) & refactor kiến trúc FE. | Merge nhánh `refactor/feature-driven-architecture` sau khi smoke test Docker luồng Training Workspace → Run → Assign & CT Dashboard. |
| **GĐ4 (4A, 4B & 4C)** — Benchmark RQ1, AWS/K3s & Fault Injection RQ2, Báo cáo | 30/11 – 25/12 | **Đang triển khai (Trọng tâm hiện tại)** | Đã có hạ tầng K8s/Argo/GitOps, Kaniko + Skopeo, Runner Gate K3s và Replay CLI `prepare/run/summarize`. | **(1)** Chạy Benchmark RQ1 thật (`2101–2103`), Candidate retrain/gate và Fairlearn subgroup.<br>**(2)** Thêm Prometheus CT metrics và Grafana CT panel.<br>**(3)** Chạy E2E và năm ca Fault Injection đo MTTR trên AWS/K3s.<br>**(4)** Hoàn thiện báo cáo KLTN và demo. |

---

<a id="giai-doan-1"></a>

## Giai đoạn 1 — Prediction Contract, Calibration, Phân tập dữ liệu & Pilot *(Đã hoàn thành)*

**Mục tiêu:** Đảm bảo mọi prediction từ serving đều xuất xác suất lớp dương đã hiệu chuẩn, lưu đủ metadata CT xuống PostgreSQL, chuẩn hóa interface huấn luyện lại (`train.py`) và chạy Pilot khóa bộ tham số trước khi chạm tập benchmark.

### 1.1. Calibration & Prediction Contract v1 *(Đã triển khai — commit `2c7c8e74`)*

1. **Đóng gói `calibration.json` & Hậu xử lý tại Serving:**
   - Chỉ lưu tham số số học và `calibration_version` trong `calibration.json` (không serialize custom Python class vào `.pt`/`.skops`).
   - **`BAF-MLP`** (`services/deep-learning-serving/`): áp dụng **Temperature Scaling** trên logit thô; từ chối khởi động nếu thiếu file calibration (`test_calibrated_service_refuses_to_start_when_calibration_missing`).
   - **`Diabetes-Logreg`** (`services/machine-learning-serving/`): giữ `class_weight="balanced"` khi train, sau đó áp dụng **Platt Scaling** trên tập `calibration` để đưa xác suất về đúng base-rate thực tế.
2. **Chuẩn hóa Output & Event (`services/model-server/`):**
   - Serving trả về `positive_class_probability` $\in [0, 1]$, `decision_threshold` thực tế đang áp dụng, `calibration_version`, `class_mapping`, và giữ nguyên `confidence` (`%`) cho caller cũ.
   - Model Server gắn `prediction_id`, `request_id`, `observed_at` (UTC), `latency`, `project_id`, `model_version_id` và phát `PredictionEvent` v1 qua Redpanda.
3. **Lưu trữ tại Consumer (`services/consumer/`):**
   - Parse và ghi đầy đủ metadata CT vào `PredictionRecord` trong PostgreSQL với idempotency theo `prediction_id`, trong cùng transaction với outbox.
   - Model ngoài phạm vi CT (`NIDS-XGBoost` multiclass) giữ fallback `null`/`{}`.

### 1.2. Phân tập dữ liệu 4-way & Chuẩn hóa `train.py` *(Đã triển khai — commit `b4eb21b3`)*

| Vai trò phân tập | **BAF-MLP** (theo `month`) | **Diabetes-Logreg** (theo `patient_nbr`) |
| --- | --- | --- |
| **1. Initial Train** | Tháng `0–3` | Cụm bệnh nhân 1 (train ban đầu) |
| **2. Validation & Calibration** | Tháng `4` (tách riêng Validation chọn ngưỡng và Calibration fit hiệu chuẩn + CBPE/ATC) | Cụm bệnh nhân 2 (tách riêng Validation và Calibration) |
| **3. Reference & Historical Holdout** | Tháng `5` (tách riêng Reference cho Evidently/mốc lỗi và Historical Holdout cho Gate) | Cụm bệnh nhân 3 (tách riêng Reference và Historical Holdout) |
| **4. Replay Stream** | Tháng `6–7` (giữ `month` trong metadata; chia tách Pilot 20% và Benchmark 80%) | Cụm bệnh nhân 4 (chia tách Pilot 20% và Benchmark 80% theo bệnh nhân) |

- **Manifest & `DatasetSnapshot` bất biến (`models/dataset_snapshot.py`):** Sinh manifest có ID mẫu ổn định, khóa nhóm, phân tập, schema, checksum từng file và định danh bằng SHA-256.
- **Chuẩn hóa `train.py` (`models/baf-mlp/training/train.py`, `models/diabetes-logreg/training/train.py`):** Hỗ trợ `--retrain_csv` và `--calibration_csv` dùng chung cho cả Initial Train và CT Retrain; tự sinh `brier_score` trong `training_report.json` và biểu đồ `calibration_reliability.png`.

### 1.3. Chạy Pilot khóa cấu hình *(Đã triển khai — commit `d3ec3584`)*

- Đã hoàn tất Pilot v2 trên dữ liệu thật cho cả hai model với 3 seed Pilot (`1701–1703`), tách độc lập hoàn toàn với 3 seed Benchmark (`2101–2103`).
- Cấu hình đã khóa và xác minh SHA-256 trong [pilot-config.lock.json](../../replay/pilot-config.lock.json) (chi tiết trong [replay/README.md](../../replay/README.md)):

| Model | Dòng Pilot | Dòng Benchmark | Window | Audit `k` | `m1` / `m2` | Quota Pilot (`verify / train / gate`) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **BAF-MLP** | 41.001 | 164.010 | 8.192 | 3 | 512 / 512 | `3.072 / 550 / 990` (tổng 4.612) |
| **Diabetes-Logreg** | 3.314 | 13.346 | 512 | 3 | 96 / 128 | `896 / 220 / 330` (tổng 1.446) |

- Quota Train và Gate v2 cộng thêm **10% dự phòng** cho nhãn đến sau hạn. Ở cả 3 seed, hai model đều thu đủ nhãn Train/Gate trong ca suy giảm ẩn; ca trễ nhãn + quota chặt và ca không feedback đều trả `HOLD` an toàn.

### Checklist nghiệm thu Giai đoạn 1
- [x] **Prediction parity (Automated):** Unit/integration test xác minh sai số xác suất, nhãn dự đoán và `decision_threshold` giữa script train và Serving API cho cả BAF (`test_predict_calibrated_pytorch_temperature_scaling_and_parity`) và Diabetes (`test_run_calibrated_inference_platt_scaling_parity`, `test_end_to_end_training_outputs_and_parity`).
- [x] **Calibration pipeline:** `train.py` xuất Brier score (`training_report.json`) và biểu đồ `calibration_reliability.png` trên tập chưa dùng để fit `calibration.json` *(cần trích ảnh/bảng từ run Champion chính thức vào báo cáo KLTN)*.
- [x] **Telemetry contract & idempotency (Automated):** Unit test xác minh `PredictionEvent` v1 tại Model Server (`test_predict_proxy_success_and_background_event`) và ghi PostgreSQL + fallback legacy tại Consumer (`test_prediction_batch_preserves_calibration_and_legacy_defaults`, `test_prediction_and_webhook_outbox_share_transaction`).
- [x] **Pilot Config Lock v2:** Đã khóa SHA-256 (`replay/pilot-config.lock.json`) và xác minh số mẫu/nhãn dương qua 3 seed Pilot.

---

<a id="giai-doan-2"></a>

## Giai đoạn 2 — Replay Engine (2A) & Control Plane CT Core (2B) *(Đã hoàn thành)*

Hai nhánh **2A** và **2B** dùng chung **một nguồn thuật toán duy nhất** tại [ct_statistics.py](../../services/control-plane/src/ct_statistics.py) (được `replay/ct_core.py` nạp trực tiếp) cho `stable_hash`, `pool_and_rank`, `wilson`, `newcombe`, `cbpe_error`, `fit_atc`, `atc_error`, `verify_error` và `decide_b4`.

### 2A. Replay Engine & Ma trận thực nghiệm RQ1 *(Đã triển khai — commit `3490e9f9`)*

- **Cài đặt:** Module `replay/rq1/` (`contracts.py`, `drift.py`, `engine.py`, `evaluator.py`, `prepare.py`, `quality.py`, `report.py`), thiết kế [rq1-design-v1.json](../../replay/rq1-design-v1.json), bộ regression `replay/tests/test_rq1.py`.
- **Nguyên tắc cách ly:** Tách rạch ròi thư mục `*-public` (features, prediction Champion, thống kê Reference) và `*-private` (ground truth, lịch feedback). Evaluator có thể chạy như container độc lập qua HTTP (`replay.rq1 serve`), chỉ mở nhãn theo request hợp lệ trong quota và trả kết quả tổng hợp.
- **Kết quả nghiệm thu 2A:**
  - Chạy đủ **630 ô fixture** trên 3 seed (6 policy `B0–B5`, đối chứng `ATC`, 4 cấu hình ablation BAF).
  - Smoke test cách ly Replay và Evaluator bằng 2 container Docker; cửa sổ đầu BAF (8.192 dòng) và Diabetes (512 dòng) khớp 100% với CT Core về pool/rank, CBPE, ATC và Evidently.
  - **Lưu ý chuyển sang GĐ4A (từ kết quả Pilot seed `1701`):** BAF `S0/S3/S4` đã sẵn sàng; tuy nhiên `Variant I/II` chưa vượt ngưỡng input drift của `S1`, còn `Variant III/IV/V` + ca xen kẽ chưa đạt tiêu chí suy giảm ghép cặp cho `S2/S5` (đang đánh dấu `BLOCKED`). Diabetes có 7 biến thể đạt, riêng `S1` theo nhóm tuổi vượt biên suy giảm cho phép của kịch bản covariate shift. Ngoài ra, bước Train/Gate/Promote trên fixture hiện là `simulated`, cần đo bằng Candidate thật ở GĐ4A.

<a id="ma-tran-rq1"></a>

#### Ma trận Kịch bản (`S0–S5`) & Đối chứng (`B0–B5`)

| Kịch bản | Mục tiêu kiểm chứng | Đối chứng | Quy tắc quyết định |
| --- | --- | --- | --- |
| **`S0`** | Ổn định (đo false trigger / retrain thừa) | **`B0`** | Không làm gì (giữ nguyên Champion ban đầu) |
| **`S1`** | Covariate shift (input đổi, chất lượng vẫn đạt) | **`B1`** | Trigger retrain ngay khi **Evidently** báo drift |
| **`S2`** | Drift gây suy giảm chất lượng (bao gồm drift lặp xen kẽ) | **`B2`** | Trigger retrain khi **CBPE** báo suy giảm (kèm đối chứng phụ **ATC**) |
| **`S3`** | Suy giảm ẩn (concept/calibration shift cục bộ dù input drift mờ) | **`B3`** | Mở nhãn ngẫu nhiên theo lịch & batch cố định, so sánh error rate |
| **`S4`** | Nhãn ẩn + feedback đến lệch nhóm + quota hữu hạn | **`B4`** | **Đề xuất:** Audit định kỳ mỗi `k` cửa sổ + tín hiệu sớm + verify 2 lượt (Newcombe–Wilson) |
| **`S5`** | Drift có hại + trễ nhãn + ngân sách chặt (+ ca không có feedback) | **`B5`** | **Oracle:** Đọc toàn bộ nhãn thật để trigger (Train & Gate vẫn chịu quota chung) |

> **Ablation (riêng BAF):** B4 bỏ audit định kỳ, B4 bỏ lượt verification thứ 2, và khảo sát độ nhạy theo mức quota.

### 2B. Control Plane CT Core (`services/control-plane/src/apps/ct/`) *(Đã triển khai — commit `acdd9154`)*

- **Data model & migrations (`0001`–`0005`):** `MaintenancePolicy`, `CTServingPeriod`, `EvidenceWindow`, `EvidenceWindowSample`, `LabelBudget`, `LabelRequest`, `LabelRequestItem`, `Feedback`, `BudgetLedgerEntry`, `MaintenanceDecision`, `MaintenanceRun`, `CTOutboxEvent`, `CTCommandReceipt`.
- **Evidence Window & Snapshot (`evidence.py`):** Hỗ trợ cả chế độ `live` (theo mốc UTC + grace period) và `replay` (theo manifest). Niêm phong snapshot lên MinIO/S3 kèm SHA-256; prediction đến muộn ghi nhận riêng không làm thay đổi membership hay checksum đã chốt.
- **Labeling & Budget Ledger (`labeling.py`, `api.py`):**
  - Gán cố định pool `verify`/`train`/`gate` trước khi mở; truy vấn nhãn bắt buộc lọc đúng `purpose`.
  - API owner (`/api/projects/{project_id}/ct/...`) và API Evaluator (`/internal/ct/label-requests/{request_id}/feedback/` với token riêng theo request).
  - Giao dịch nguyên tử `reserve → commit → release` kèm `Idempotency-Key` (trùng key + cùng payload trả kết quả cũ; khác payload trả `409 Conflict`).
- **Kết quả smoke test Docker Compose:** Đã niêm phong 8.192 prediction BAF-MLP và 512 prediction Diabetes-Logreg, khớp 100% SHA-256 khi đọc lại từ MinIO, tính đủ CBPE/ATC + Evidently, hoàn tất `reserve(2) → commit(1) → release(1)`.

### Checklist nghiệm thu Giai đoạn 2
- [x] **Replay Determinism:** Cùng manifest, seed và config sinh ra chính xác cùng cửa sổ, phân bổ pool, thứ tự yêu cầu và lịch nhãn đến (`test_rq1.py`, `test_pilot.py`).
- [x] **Data Isolation:** Pool không giao nhau, Evaluator từ chối request tương lai hoặc sai pool, bundle public và report không rò nhãn thô (`test_evaluator_rejects_future_and_cross_pool_requests`, `test_cli_public_bundle_and_reports_have_no_raw_labels`).
- [x] **Concurrency & Ledger Invariant:** Đã kiểm thử trên PostgreSQL với 20 request `reserve` đồng thời, retry sau lỗi ghi ledger, feedback trùng/quá hạn và release (`test_20_concurrent_postgres_reservations`, `test_label_budget_feedback_release_and_idempotency`, `test_failed_ledger_write_rolls_back_and_retry_can_commit`).
- [x] **Snapshot Integrity:** Đã kiểm thử unit & smoke Docker Compose — snapshot đã chốt giữ nguyên membership và SHA-256 checksum dù có lỗi storage tạm thời hoặc prediction event đến muộn (`test_seal_freezes_membership_across_failed_storage_and_late_events`).

---

<a id="giai-doan-3"></a>

## Giai đoạn 3 — Policy B4, Điều phối Pipeline, Evaluation Gate, K3s Wiring & CT Dashboard *(Đã hoàn thành)*

**Mục tiêu:** Hiện thực hóa bộ não ra quyết định B4, vòng lặp điều phối khép kín an toàn trên Docker Compose, tích hợp đầy đủ execution backend cho K3s Production (Argo Workflows + Kubeflow Trainer) và xây dựng giao diện vận hành CT Dashboard.

### 3.1. Verification Engine & Bảng quyết định B4 *(Đã triển khai — commit `110044f6`)*

- Đo chênh lệch error rate $(e_t - e_{\text{ref}})$ tại đúng `decision_threshold` đang phục vụ với khoảng tin cậy **Newcombe–Wilson 95%** $[L, U]$ xét sai số mẫu của cả hai tập (`ct_statistics.py`, `policy.py`).
- Áp dụng hai lớp bảo vệ: `min_positive_labels` (tránh kết luận `KEEP` mù khi lớp dương hiếm ở BAF) và ngưỡng bất đồng estimator $|\hat{e}_{\text{CBPE}} - \hat{e}_{\text{label}}| > \tau_{\text{disagree}}$.

| Điều kiện đầu vào | Hành động |
| --- | --- |
| Chưa có tín hiệu drift/estimator và chưa tới lịch audit `k` | `KEEP` *(tiếp tục giám sát)* |
| Đến lịch audit `k` hoặc có tín hiệu, chưa verify lượt 1 và còn quota | `REQUEST_LABELS` *(lượt 1: $m_1$ mẫu)* |
| Đủ bằng chứng và `U ≤ δ_keep` | `KEEP` *(đã xác minh đạt)* |
| Sau lượt 1 vẫn bất định (`L ≤ δ_harm < U`), hoặc thiếu `min_positive_labels`, hoặc bất đồng CBPE (`> τ_disagree`), và còn quota | `REQUEST_LABELS` *(lượt 2: tối đa $m_2$ mẫu)* |
| Đủ bằng chứng `L > δ_harm`, **VÀ** đủ nhãn `train` + đủ quota `gate` | `RETRAIN` |
| Xác nhận suy giảm (`L > δ_harm`) nhưng thiếu nhãn `train` hoặc `gate` | `HOLD` *(phát yêu cầu thu thêm nhãn train/gate nếu còn quota)* |
| Bất định sau 2 lượt, thiếu feedback đến hạn, hoặc hết quota | `HOLD` *(ghi rõ lý do và điều kiện xét lại)* |

### 3.2. Điều phối 4 bước, Evaluation Gate & Bảo vệ Champion *(Đã triển khai — commit `110044f6`)*

1. **Khởi tạo & Huấn luyện (`datasets.py`, `pipeline.py`):** Tạo duy nhất 1 active `MaintenanceRun`/Project, tổng hợp `retrain_csv` + `calibration_csv` từ snapshot đã niêm phong và nhãn `train` hợp lệ trong ledger; đẩy qua `CTOutboxEvent` → `TrainingJob` → `Build/Register` → `Candidate` với `idempotency_key` tránh tạo job logic trùng.
2. **Staging & `EvaluationGate` Runner (`services/evaluation-gate/runner.py`, `gate.py`):**
   - Triển khai Candidate ở chế độ staging nội bộ (không nhận traffic production).
   - Runner độc lập gọi HTTP song song tới Staging Candidate và Expected Champion trên `gate_snapshot` + `historical holdout`, chấm **Average Precision** (BAF) / **Balanced Accuracy** (Diabetes) cùng guardrail Recall và Brier score; kiểm tra fail-closed nếu sai `model_version_id`.
   - Sau khi Gate đạt, runner tái chấm Reference và Calibration để chuẩn bị baseline cho Candidate mới.
3. **Cutover & Rollback (`publication.py`, `tasks.py`):**
   - Kiểm tra `expected_champion_id` dưới khóa Project trước khi cutover (nếu Champion đã bị đổi thủ công → chuyển `superseded`).
   - Chuyển sang **`verifying_cutover`**, giữ sống `previous_deployment` suốt cửa sổ quan sát (600s theo Pilot lock), tự động **`rolled_back`** nếu Candidate lỗi liên tục quá ngưỡng (120s), hoặc dừng runtime cũ và chốt **`applied`** khi khỏe.
4. **Kết quả Local E2E trên Docker Compose:**
   - **Happy path → `applied`:** Fixture có kiểm soát đi hết vòng Evidence → Train → Build → Gate (Balanced Accuracy 0,50 → 1,00) → Cutover → `applied`; cùng URL `/projects/{project_id}/champion/predict` chuyển sang UUID Candidate, kích hoạt baseline mới và dừng runtime cũ.
   - **Rollback path → `rolled_back`:** Dừng container Candidate sau cutover làm run tự chuyển sang `rolled_back`; route Champion khôi phục HTTP 200 trả UUID Version cũ.
   - **Smoke BAF S3 & Diabetes S5:** BAF S3 chốt 6 cửa sổ, mở 797 nhãn verify và xác nhận suy giảm ẩn ở 2 cửa sổ; Diabetes S5 nhãn trễ ghi 256 nhãn verify rồi `HOLD` khi bằng chứng còn bất định; biến thể không feedback `HOLD` với 0 nhãn sử dụng.

### 3.3. Tích hợp vòng CT cho K3s Production *(Đã triển khai — commits `031b0dc2`, `50a7c0dd`)*

- **Kaniko và Skopeo** chia hai bước trong Argo Build Workflow. Kaniko xuất Docker archive, sau đó Skopeo push lên Harbor. Ghi digest executor trong bằng chứng thực nghiệm để các lượt đo dùng cùng phiên bản.
- **Argo Evaluation Gate WorkflowTemplate:** Đã bổ sung `k8s/argo/workflows/evaluation-gate/` (`workflow.yaml`, `network-policy.yaml`, `kustomization.yaml`), EventSource/Sensor (`k8s/argo/events/`), `services/control-plane/src/apps/ct/argo_gate.py`, migration `0005_gate_workflow_observation`, cấu hình CI/CD build & promote image `evaluation-gate` (`.github/workflows/ci.yml`, `.github/workflows/cd.yml`).
- **Static K8s Validation:** Đã cập nhật `k8s/verify/validate/validate_execution.py` kiểm tra manifest render, RBAC, NetworkPolicy và trạng thái Workflow.

### 3.4. Giao diện Continuous Training Dashboard & Refactor FE *(Đã triển khai — PR #126 & nhánh `refactor/feature-driven-architecture`)*

- **CT Dashboard (`web/src/features/ct/`):** Đã triển khai đầy đủ giao diện quản lý CT theo Project gồm danh sách & chi tiết **Evidence Windows**, **Label Requests** (nhập feedback, hủy request, cấp **Evaluator Token**), và **Maintenance Runs** (timeline tiến độ, kết quả Gate, trạng thái `verifying_cutover`/`applied`/`rolled_back`/`superseded`), hỗ trợ song ngữ EN/VI và 15 unit test (`ContinuousTrainingPage.test.tsx`).
- **Chuẩn hóa kiến trúc FE (`refactor/feature-driven-architecture`):** Đã chuẩn hóa i18n, design tokens, gom nhóm `shared/components/`, chuẩn hóa query keys & cache Project/Version, tách Training Workspace/Editor/Assign flow và dọn mã thừa (50/50 test file, 204/204 test, `quality`, `lint`, `build` đều xanh).

### Checklist nghiệm thu Giai đoạn 3
- [x] **Shared Decision Engine:** Control Plane (`apps/ct/policy.py`) và Replay Engine (`replay/rq1/engine.py`) thực thi chung một module thuật toán `ct_statistics.py`, đã kiểm thử các ca biên (`min_positive_labels`, `τ_disagree`, cạn quota, nhãn trễ, không feedback).
- [x] **Local E2E Happy Path & Rollback:** Đã chạy thành công trên Docker Compose tới `applied`, kích hoạt `rolled_back` khi dừng Candidate, và kiểm thử BAF S3 / Diabetes S5.
- [x] **Safety & Failure Cases (Automated):** Đã kiểm thử đầy đủ 4 tình huống trong `test_automation.py`: (1) Gate fail giữ Champion, (2) Candidate lỗi không publish / tự `rolled_back`, (3) Manual rollout làm run không publish (`superseded`), (4) Repeat delivery tái sử dụng job identity.
- [x] **K3s Production Wiring & CT Dashboard:** Đã hoàn thiện WorkflowTemplate `evaluation-gate`, Argo Events/Sensor, CI/CD promotion và CT Dashboard UI.
- [ ] **Merge & Smoke Test FE cuối cùng:** Kiểm thử thủ công trên Docker Compose nhánh `refactor/feature-driven-architecture` (luồng Training Workspace → Run → Assign và trang CT Dashboard) rồi merge về `main` để đóng băng bản code chuẩn bị cho GĐ4B.

---

<a id="giai-doan-4"></a>

## Giai đoạn 4 — Benchmark RQ1, AWS/K3s & Fault Injection RQ2, Báo cáo KLTN *(Đang triển khai — Trọng tâm từ 13/12 đến 25/12/2026)*

Đây là **giai đoạn quyết định chất lượng KLTN**, tập trung vào thu thập đầy đủ bằng chứng định lượng cho **RQ1** và **RQ2**, hoàn thiện observability CT, và tổng hợp báo cáo/demo.

### Việc cần làm ngay (Pre-flight trước khi bấm chạy thực nghiệm)

1. **Merge nhánh FE về `main`:** Smoke test nhanh trên Docker Compose (Workspace chỉnh sửa → Run → Assign, xem lại CT Dashboard) và merge `refactor/feature-driven-architecture` → `main` để mọi image promote lên AWS/K3s đồng bộ một nhánh duy nhất.
2. **Đóng băng bằng chứng GĐ1–GĐ3 cho báo cáo:** Lưu lại bảng/ảnh `calibration_reliability.png` + Brier score của Champion BAF-MLP và Diabetes-Logreg, cùng log 1 lượt E2E telemetry (Model Server → Redpanda → Consumer → PostgreSQL) cho phần mô tả hệ thống.
3. **Giải quyết các ô `BLOCKED` của kịch bản `S1/S2/S5` trên Pilot (chỉ dùng dữ liệu Pilot `1701–1703`):**
   - Kiểm tra nguyên nhân `Variant I/II` (BAF `S1`), `Variant III/IV/V` + ca xen kẽ (BAF `S2/S5`), và `age` shift (Diabetes `S1`) chưa khớp ngưỡng trong `replay/rq1-design-v1.json`.
   - Điều chỉnh thiết kế kịch bản (ví dụ cường độ shift hoặc tổ hợp biến thể trong `rq1-design-v2.json`) và xác minh lại 100% ô không còn `BLOCKED` trên Pilot trước khi chạm vào tập Benchmark.

---

### 4A. Thực nghiệm Benchmark RQ1 (`S0–S5 × B0–B5` + Ablation + Subgroup) *(Cần triển khai)*

#### Bước thực hiện
1. **Chuẩn bị bundle Benchmark đã niêm phong:**
   - Chạy `python -m replay.rq1 prepare <model> benchmark ... --benchmark <bundle-benchmark-v2>` với 3 seed chính thức **`2101`, `2102`, `2103`** cho cả `baf-mlp` và `diabetes-logreg`.
   - Lưu tách biệt `*-public` và `*-private` (chỉ Evaluator đọc `*-private`, không đưa nhãn thật vào Git).
2. **Chạy toàn bộ ma trận `S0–S5 × B0–B5` + ATC + Ablation (BAF):**
   - Thu thập đầy đủ `result.json`, `timing.json`, `cells.csv`, `paired.csv`, `summary.json` qua 3 seed ghép cặp.
   - Ghi nhận: Detection rate, Missed degradation rate, False trigger rate, số trigger / retrain / promote, số nhãn mở theo từng pool (`verify`/`train`/`gate`), số nhãn dương thu được, MAE của CBPE/ATC.
3. **Đo chất lượng Candidate & Thời gian phục hồi thực tế (End-to-End Retrain + Gate):**
   - Hiện tại Replay Engine offline đánh dấu bước Train/Gate/Promote là `simulated` (hoặc `READY_FOR_RETRAIN` trên Pilot).
   - Cần chạy huấn luyện Candidate thật (`train.py --retrain_csv ... --calibration_csv ...`) và chấm Evaluation Gate thật trên các trigger của `B1–B5` ở các kịch bản suy giảm (`S2`, `S3`, `S5`) để đo chính xác:
     - Mức cải thiện Average Precision (BAF) / Balanced Accuracy (Diabetes) sau khi promote;
     - Tỷ lệ Candidate bị Gate loại (do không đủ margin hoặc vi phạm guardrail);
     - **Thời gian phục hồi chất lượng** (số cửa sổ / thời gian từ lúc bắt đầu suy giảm → trigger → train → promote về lại biên chấp nhận).
4. **Phân tích phụ (Fairness subgroup cho Diabetes):**
   - Theo `System_Development_Summary.tex` §4.2, chạy bổ sung `Fairlearn MetricFrame` trên kết quả Champion và Candidate của `Diabetes-Logreg` theo subgroup (tuổi/giới tính/chuyên khoa) để bổ sung vào phần đánh giá tổng quát hóa (không tách thành RQ độc lập).
5. **Tổng hợp bảng biểu & phân tích độ bất định:**
   - Xuất bảng so sánh riêng cho **BAF-MLP** và **Diabetes-Logreg** (trung bình ± độ lệch chuẩn qua 3 seed ghép cặp `2101–2103`, chênh lệch B4 so với từng baseline B0–B3 và khoảng cách tới B5 Oracle).
   - Ghi rõ giới hạn của môi trường replay mô phỏng và lý do các trường hợp `HOLD`.

---

### 4B. Observability CT, Triển khai AWS/K3s & Fault Injection RQ2 *(Cần triển khai)*

#### 1. Bổ sung Prometheus Metrics & Grafana Dashboard cho CT *(Chưa có — cần làm trước khi dựng cụm)*
Hiện `services/control-plane/src/common/telemetry/metrics.py` mới có HTTP/Celery metrics, và `k8s/platform/observability/prometheus-rule.yaml` mới có alert hạ tầng node. Cần bổ sung:
- **Metrics phía Control Plane (`apps/ct/`):**
  - `ct_budget_remaining` (`Gauge`, labels: `project_id`, `episode`, `pool`) — theo dõi ngân sách còn lại theo từng pool `verify`/`train`/`gate`.
  - `ct_maintenance_run_state` (`Gauge`, labels: `project_id`, `state`) — theo dõi trạng thái state machine (`verifying_cutover`, `applied`, `rolled_back`, `superseded`, ...).
  - `ct_recovery_mttr_seconds` (`Histogram`, labels: `fault_type`, `outcome`) — đo thời gian từ khi thành phần lỗi hoạt động lại / phát hiện sự cố đến khi vòng CT phục hồi hoặc rollback xong.
  - Bổ sung counter cho quyết định B4 (`ct_decisions_total` theo `action`) và kết quả Gate (`ct_gate_evaluations_total` theo `verdict`).
- **Grafana CT Dashboard & Alert Rules (`k8s/platform/observability/`):**
  - Tạo ConfigMap dashboard Grafana hiển thị trực tiếp `budget_remaining`, `maintenance_run_state`, `mttr_seconds` (median/p95), trạng thái label request và tỷ lệ lỗi predict probe.

#### 2. Dựng cụm AWS/K3s & Chạy 1 vòng CT E2E trên cụm thật
1. Provision hạ tầng AWS/K3s bằng Terraform + Ansible và đồng bộ ArgoCD GitOps (`k8s/gitops/production/`).
2. Promote đầy đủ image `control-plane`, `model-server`, `evidently`, `evaluation-gate` (thay tag `bootstrap` bằng commit SHA qua CD) và xác nhận `pytest k8s/verify/validate -q` xanh.
3. Kiểm tra Job migration đã chạy xong `ct.0005_gate_workflow_observation`; bật `CT_ENABLED=true` trong ConfigMap Production cho API, Celery worker và Beat.
4. Cấu hình Project demo bằng `configure_ct provision` (chọn `--training-cpu-profile large` cho BAF hoặc `medium` cho Diabetes).
5. Chạy **ít nhất 1 vòng CT hoàn chỉnh trên cụm thật** từ `Prediction` → `EvidenceWindow` → `B4` → **Argo + Kubeflow Trainer** → **Kaniko + Skopeo** → **Argo `evaluation-gate` Pod** → `verifying_cutover` → `applied`.
   - Lưu bằng chứng: Staging Candidate không nhận traffic production; cùng endpoint `/projects/{project_id}/champion/predict` đổi sang `model_version_id` mới sau cutover; lineage hiển thị đầy đủ trên CT Dashboard.

#### 3. Thực thi 5 kịch bản Fault Injection & Đo MTTR (RQ2)
Thực hiện lặp lại có kiểm soát trên cụm AWS/K3s (ghi nhận run ID, Workflow UID, timestamp sự cố, timestamp phục hồi, trạng thái DB/Ledger và kết quả predict probe liên tục):

| Ca lỗi (Fault Injection) | Cách gây lỗi trên AWS/K3s | Bằng chứng & Chỉ số cần thu thập |
| --- | --- | --- |
| **1. Request/Feedback trùng & Tranh chấp quota** | Gửi burst request `reserve` và `feedback` trùng/sai payload/quá hạn đồng thời vào API. | Ledger & counter chứng minh `held + used ≤ quota`, mỗi nhãn chỉ tính đúng 1 lần, sai payload trả `409`. |
| **2. Worker chết sau commit hoặc trước callback** | `kubectl delete pod` đối với Celery worker / Control Plane pod ngay sau khi ghi outbox hoặc giữa bước điều phối. | Outbox/Reconciler nối lại đúng 1 logical `MaintenanceRun` và job; trace `attempt` trước & sau phục hồi; đo MTTR. |
| **3. Mất callback, trễ, trùng hoặc đảo thứ tự** | Chặn/drop callback tạm thời hoặc gửi lại callback cũ / callback sai thứ tự từ Argo Events. | Reconciler tra cứu trạng thái Workflow trực tiếp từ Kubernetes API, bỏ qua callback trùng/cũ an toàn; `0` job trùng. |
| **4. Training/Build/Gate timeout, lỗi S3 hoặc sai checksum** | Gây timeout/fail pod hoặc làm sai lệch checksum object S3 đầu vào/đầu ra. | Pipeline retry theo cấu hình hoặc dừng có `reason_code`; snapshot đã niêm phong còn nguyên vẹn; Champion không bị ảnh hưởng. |
| **5. Đổi Champion thủ công, Gate fail, hoặc lỗi sau cutover** | (a) Chạy Gate với Candidate kém; (b) đổi Champion thủ công khi run đang chạy; (c) kill pod Candidate trong pha `verifying_cutover`. | Trace `expected_champion_id` → `superseded`, Gate fail giữ Champion, và lỗi sau cutover tự `rolled_back` về `previous_deployment`; predict probe giữ HTTP 200 (đo thời gian gián đoạn & MTTR). |

---

### 4C. Tổng hợp kết quả, Báo cáo KLTN & Demo bảo vệ *(Hạn 25/12/2026)*

1. **Cập nhật tài liệu tổng quan:** Cập nhật lại bảng hiện trạng và kết quả trong [System_Development_Summary.tex](../../graduate/topic/summary/System_Development_Summary.tex) để phản ánh đúng trạng thái đã triển khai.
2. **Hoàn thiện báo cáo KLTN:**
   - Chương kiến trúc & thiết kế (dẫn chiếu hợp đồng dữ liệu, state machine, sơ đồ K3s/Argo/Kubeflow, CT Dashboard).
   - Chương thực nghiệm **RQ1** (bảng so sánh `B0–B5`, biểu đồ trade-off label cost vs. detection/recovery, ablation BAF, subgroup Diabetes).
   - Chương thực nghiệm **RQ2** (bảng kết quả 5 ca Fault Injection, bất biến an toàn, bảng **MTTR trung vị và p95**, ảnh chụp Grafana CT panel và CT Dashboard).
   - Phân tích rủi ro, chi phí vận hành và giới hạn phạm vi (trung thực theo `System_Development_Summary.tex` §6).
3. **Chuẩn bị gói tái lập & kịch bản Demo bảo vệ:**
   - Lưu đủ commit hash, `pilot-config.lock.json`, `rq1-design`, manifest SHA-256, seed và câu lệnh chạy lại.
   - Chuẩn bị kịch bản demo trực tiếp (hoặc video dự phòng kèm ảnh chụp cụm AWS/K3s) đi qua vòng CT trên giao diện CT Dashboard.

---

### Tiêu chí nghiệm thu cuối cùng của KLTN (Giai đoạn 4)

- [ ] **0** lần vi phạm ngân sách nhãn ($B_{\text{verify}} + B_{\text{train}} + B_{\text{gate}} \le B_{\text{total}}$) trên cả RQ1 và RQ2.
- [ ] **0** logical job hoặc cập nhật deployment trùng lặp dưới retry, mất callback và crash worker.
- [ ] **0** lần chuyển sai Champion; Candidate fail / `HOLD` / crash-loop không làm gián đoạn Champion đang phục vụ.
- [ ] **100%** quyết định có đầy đủ lineage xuyên suốt (Evidence Snapshot → Policy → Label Ledger → Training/Build/Gate → Deployment).
- [ ] Hoàn tất bảng so sánh **`S0–S5 × B0–B5`** trên tập Benchmark (`2101–2103`) cho cả **BAF-MLP** (kèm ablation) và **Diabetes-Logreg** (kèm Fairlearn subgroup), bao gồm chất lượng Candidate thật và thời gian phục hồi.
- [ ] Có Prometheus metrics (`ct_budget_remaining`, `ct_maintenance_run_state`, `ct_recovery_mttr_seconds`), Grafana CT Dashboard, ít nhất **1 vòng CT E2E trên AWS/K3s**, và báo cáo **MTTR trung vị + p95** cho đủ **5 kịch bản Fault Injection**.
