# Lộ trình triển khai Continuous Training

Tài liệu này là **hướng dẫn triển khai từng bước** để hiện thực hóa [mục tiêu KLTN và kiến trúc tổng quan](mlops-paas-overview-and-progress.md).

- **Môi trường phát triển:** Docker Compose + MinIO + Redpanda + PostgreSQL.
- **Môi trường nghiệm thu RQ2:** AWS/K3s + Argo Workflows (BuildKit Rootless & Skopeo) + Kubeflow Trainer.
- **Mốc hoàn thành trong đề cương:** **25/12/2026** (ghi chú rõ các hạng mục phụ thuộc lịch dựng cụm AWS/K3s).
- **Tài liệu đối chiếu:** Đề cương §4–5 ([PDF](../../graduate/target/references/DeCuongKLTN_HoangTNV_ThaiBN.pdf)) và Tổng quan hệ thống §4, §7–8 ([PDF](../../graduate/target/summary/System_Development_Summary.pdf)).

```mermaid
flowchart LR
    P1["Giai đoạn 1<br/>Contract, Calibration & Pilot"] --> P2A["Giai đoạn 2A<br/>Replay Engine RQ1"]
    P1 --> P2B["Giai đoạn 2B<br/>Control Plane CT Core"]
    P2A --> P3["Giai đoạn 3<br/>Policy B4, Gate & Local E2E"]
    P2B --> P3
    P3 --> P4A["Giai đoạn 4A<br/>Benchmark RQ1"]
    P3 --> P4B["Giai đoạn 4B<br/>AWS/K3s & Fault Injection RQ2"]
```

---

<a id="giai-doan-1"></a>

## Giai đoạn 1 — Prediction Contract, Calibration & Pilot

**Mục tiêu:** Đảm bảo mọi prediction từ serving đều xuất xác suất lớp dương đã hiệu chuẩn, lưu đủ metadata CT xuống PostgreSQL, chuẩn hóa interface huấn luyện lại (`train.py`) và chạy pilot để khóa bộ tham số cho toàn bộ thực nghiệm.

### 1.1. Calibration & Prediction Contract v1

#### Việc cần làm
1. **Đóng gói `calibration.json` & Hậu xử lý tại Serving:**
   - Chỉ lưu tham số số học và `calibration_version` trong `calibration.json` (tuyệt đối không serialize custom Python class vào `.pt`/`.skops`).
   - **`BAF-MLP`** (`deep-learning-serving`): áp dụng **Temperature Scaling** trên logit thô.
   - **`Diabetes-Logreg`** (`machine-learning-serving`): giữ `class_weight="balanced"` khi train, sau đó áp dụng **Platt Scaling** trên tập `calibration` để đưa xác suất về đúng base-rate thực tế.
2. **Chuẩn hóa Output & Event (`services/model-server/`):**
   - Serving trả về: `positive_class_probability` $\in [0, 1]$, `decision_threshold` thực tế đang áp dụng, `calibration_version`, `class_mapping`, và giữ nguyên `confidence` (`%`) cho caller hiện tại.
   - Model Server gắn thêm `prediction_id`, `request_id`, `observed_at` (UTC), `latency`, `project_id`, `model_version_id` rồi publish `PredictionEvent` v1 qua Redpanda.
3. **Lưu trữ tại Consumer (`services/consumer/`):**
   - Parse đủ 4 trường CT mới và ghi vào `PredictionRecord` trong PostgreSQL với idempotency theo `prediction_id`.
   - Các model ngoài phạm vi CT (ví dụ `NIDS-XGBoost` multiclass) giữ fallback `null`/`{}` cho metadata CT.
   - Nếu bản ghi thuộc model CT nhưng thiếu xác suất hoặc metadata calibration, đánh dấu là *thiếu dữ liệu* khi chốt Evidence Window.

### 1.2. Phân tập dữ liệu & Chuẩn hóa `train.py`

#### Quy ước chia tập (4-way split không rò rỉ)

| Vai trò phân tập | **BAF-MLP** (theo `month`) | **Diabetes-Logreg** (theo `patient_nbr`) |
| --- | --- | --- |
| **1. Initial Train** | Tháng `0–3` | Cụm bệnh nhân 1 (train ban đầu) |
| **2. Validation & Calibration** | Tháng `4` (tách riêng phần Validation để chọn cấu hình/ngưỡng, và phần Calibration để fit bộ hiệu chuẩn + CBPE/ATC) | Cụm bệnh nhân 2 (tách riêng Validation và Calibration theo cùng nguyên tắc) |
| **3. Reference & Historical Holdout** | Tháng `5` (tách riêng Reference cho Evidently/mốc lỗi, và Historical Holdout cho Evaluation Gate) | Cụm bệnh nhân 3 (tách riêng Reference và Historical Holdout) |
| **4. Replay Stream** | Tháng `6–7` (giữ `month` làm metadata thứ tự) | Cụm bệnh nhân 4 (episode, thứ tự, độ trễ nhãn mô phỏng theo seed) |

#### Việc cần làm
1. **Tạo Manifest & DatasetSnapshot bất biến:**
   - Sinh manifest từ dữ liệu gốc gồm: ID mẫu ổn định, khóa nhóm (`patient_nbr` nếu có), nguồn dữ liệu, phân tập, episode/thứ tự, seed, schema, số mẫu và checksum từng file.
   - Định danh `DatasetSnapshot` bằng hash **SHA-256** của manifest + checksum payload. Giữ `month` và ID bệnh nhân trong metadata.
2. **Cập nhật `train.py` cho cả 2 model:**
   - Bổ sung tham số `--retrain_csv` và `--calibration_csv` (nhận trực tiếp `raw features + Label`) để dùng chung 1 script cho cả Initial Train và CT Retrain.
   - Khi retrain, `retrain_csv` ghép **Initial Train** với các mẫu đã mở nhãn thuộc pool `train` theo recipe đã chốt; dùng `calibration_csv` (partition calibration đã niêm phong) để fit `calibration.json` mới cho Candidate.

### 1.3. Chạy Pilot khóa cấu hình

Dùng một episode riêng để pilot và **khóa phiên bản cấu hình** trước khi mở nhãn benchmark:
- Seed chính thức, kích thước Evidence Window, độ trễ nhãn mô phỏng.
- Lịch audit `k`, kích thước 2 lượt mở nhãn `m1`, `m2`, ngưỡng `min_positive_labels` (cho BAF).
- Quota tổng và quota từng pool (`verify`, `train`, `gate`), số mẫu tối thiểu để retrain/gate.
- Ngưỡng policy (`δ_keep`, `δ_harm`, `τ_disagree`), tiêu chí Gate, thời gian giữ `previous_deployment` (`verifying_cutover`) và timeout phục hồi.
- Xuất bảng thống kê số mẫu & số nhãn dương theo từng phân tập, kịch bản và pool. Nếu pool nào thiếu mẫu, điều chỉnh recipe/window/quota và chạy lại pilot.

**Kết quả Pilot offline:** Cả hai model đạt điều kiện cung cấp nhãn với cấu hình
v2. Quota Train và Gate có 10% dự phòng cho nhãn đến sau hạn. Các ngưỡng xác
minh và Gate giữ nguyên từ v1. Cấu hình khóa và số liệu Pilot có trong
[Pilot config v2](../../replay/pilot-config.lock.json) và [báo cáo Pilot](../../replay/README.md).

### Checklist nghiệm thu Giai đoạn 1
- [ ] **Prediction parity:** Chạy cùng raw input qua script gốc và HTTP Serving API cho cả BAF và Diabetes → sai số tuyệt đối xác suất `< 1e-5`, nhãn dự đoán và `decision_threshold` khớp 100%.
- [ ] **Calibration report:** Báo cáo Brier score và biểu đồ reliability trên dữ liệu chưa từng dùng để fit `calibration.json`.
- [ ] **End-to-end Telemetry:** Gửi qua luồng Model Server → Redpanda → Consumer → PostgreSQL các ca: lớp dương, lớp âm, gần ngưỡng, và gửi lặp event (kiểm tra idempotency theo `prediction_id`). Đọc lại đủ contract từ DB.
- [x] **Pilot Config:** Đã khóa version và xác minh SHA-256. Báo cáo có bảng đếm mẫu và nhãn dương của Pilot.

---

<a id="giai-doan-2"></a>

## Giai đoạn 2 — Replay Engine (2A) & Control Plane CT Core (2B)

Hai nhánh **2A** và **2B** có thể triển khai song song sau Giai đoạn 1, và **bắt buộc dùng chung** module chia pool, estimator (CBPE/ATC) và logic verification.

### 2A. Replay Engine & Ma trận thực nghiệm RQ1

Replay Engine offline dùng [thiết kế RQ1 v1](../../replay/rq1-design-v1.json)
và Pilot lock v2. [Hướng dẫn chạy](../../replay/README.md#replay-engine-cho-rq1)
bao gồm chuẩn bị bundle, chạy Evaluator riêng, chạy từng ô hoặc cả ma trận
và tổng hợp chênh lệch ghép cặp. Train, Gate và Promote trên fixture là
các bước mô phỏng. Chất lượng Candidate và thời gian phục hồi được đo khi
pipeline của giai đoạn 3 sẵn sàng.

Nghiệm thu 2A chạy 630 ô fixture trên ba seed. Smoke Pilot cách ly Replay
và Evaluator bằng hai container. Cửa sổ đầu của BAF (8.192 prediction) và
Diabetes (512 prediction) khớp CT Core về pool/rank, CBPE, ATC và Evidently.
Ở seed Pilot `1701`, BAF S0/S3/S4 đã sẵn sàng. Variant I/II chưa vượt ngưỡng
input drift của S1. Variant III/IV/V và ca xen kẽ chưa đạt tiêu chí suy giảm
ghép cặp cho S2/S5. Diabetes có bảy biến thể đủ điều kiện. S1 theo nhóm
tuổi vượt biên suy giảm cho phép của kịch bản covariate shift.

#### Nguyên tắc thiết kế Replay
- Phát dữ liệu theo `observed_at` và từng cửa sổ.
- Dùng khóa mẫu ổn định + seed cố định để gán sẵn nhãn thuộc pool `verify`, `train`, `gate` trước khi mở nhãn.
- **Tách biệt Ground Truth:** Evaluator là nơi duy nhất giữ toàn bộ nhãn thật để tính metric đánh giá; policy và pipeline CT chỉ được đọc nhãn thông qua yêu cầu mở nhãn hợp lệ trong quota.
- Khi so sánh `B0–B4`, giữ cố định: episode, lịch nhãn đến, phân bổ pool và thứ tự lấy mẫu.

<a id="ma-tran-rq1"></a>

#### Ma trận Kịch bản (`S0–S5`)

| Mã | Kịch bản | Quy ước dữ liệu cho **BAF** & **Diabetes** |
| --- | --- | --- |
| **`S0`** | Ổn định (đo false trigger/retrain sai) | **BAF:** dùng `month 6` giữ phân phối gần `month 5`.<br>**Diabetes:** cụm replay gốc ổn định. |
| **`S1`** | Covariate shift (chất lượng vẫn đạt) | **BAF:** `Variant I/II` (shift input, giữ $P(Y\|X)$).<br>**Diabetes:** shift `age` / `admission_source_id` giữ $P(Y\|X)$. |
| **`S2`** | Drift gây suy giảm chất lượng | **BAF:** `Variant III/IV/V` + biến thể drift lặp lại xen kẽ (`month 6 ↔ Variant`).<br>**Diabetes:** shift theo nhóm `medical_specialty` làm giảm Balanced Accuracy. |
| **`S3`** | Suy giảm ẩn (concept/calibration shift) | Tiêm shift $P(Y\|X)$ cục bộ theo nhóm tuổi hoặc kênh thanh toán dù input drift chưa rõ; ghi nhận loại shift và chất lượng thực. |
| **`S4`** | Nhãn ẩn + Quota hữu hạn | Biến thể feedback đến lệch theo `customer_age >= 50` / `payment_type` (BAF) hoặc nhóm tuổi/chuyên khoa (Diabetes). Ghi mức độ sai lệch so với ground truth. |
| **`S5`** | Drift có hại + Trễ nhãn + Ngân sách chặt | Kết hợp `S2` + độ trễ nhãn + quota chặt. Thêm biến thể **không cung cấp feedback** để kiểm tra hành vi `HOLD` an toàn khi thiếu nhãn. |

#### Ma trận Đối chứng (`B0–B5`)

| Mã | Quy tắc quyết định |
| --- | --- |
| **`B0`** | Không làm gì (giữ nguyên Champion ban đầu). |
| **`B1`** | Trigger retrain ngay khi **Evidently** báo drift. |
| **`B2`** | Trigger retrain khi **CBPE** báo suy giảm (chạy thêm **ATC** làm đối chứng phụ cùng điều kiện). |
| **`B3`** | Mở nhãn ngẫu nhiên theo lịch & batch size cố định, so sánh error rate với mốc đã khóa. |
| **`B4`** | **Đề xuất:** Audit định kỳ mỗi `k` cửa sổ + tín hiệu sớm, xác minh 2 lượt bằng nhãn thật theo khoảng tin cậy Newcombe–Wilson. |
| **`B5`** | **Oracle:** Đọc toàn bộ nhãn thật để trigger (chỉ dùng cho giám sát trigger; bước Train và Gate vẫn tuân thủ pool và quota chung). |

> **Ablation (riêng BAF):** Chạy thêm cấu hình B4 bỏ audit định kỳ, bỏ lượt verification thứ 2, và khảo sát độ nhạy theo mức quota.

#### Chỉ số Evaluator cần ghi nhận
- **Chất lượng phát hiện:** Detection rate, Missed degradation rate, False trigger rate (trên các cửa sổ ổn định).
- **Hiệu quả vận hành:** Số trigger / số lần train / số lần promote; thời gian từ lúc suy giảm → trigger → bắt đầu train → phục hồi về biên chấp nhận (đánh dấu nếu hết episode vẫn chưa phục hồi).
- **Chi phí & Estimator:** MAE của CBPE/ATC, metric từng case, số nhãn mở theo từng pool (`verify`/`train`/`gate`), số nhãn dương thu được, số Candidate bị Gate loại, chi phí compute/latency.

---

### 2B. Control Plane CT Core (`services/control-plane/src/apps/ct/`)

CT Core trên Docker Compose có hướng dẫn [khởi tạo episode, tạo Evidence
Window và sử dụng API feedback](../dev/control-plane-ct-core.md). Chế độ
vận hành dùng cửa sổ UTC. Chế độ Replay dùng khoảng sự kiện theo manifest
và kích thước đã chốt ở Pilot.

Smoke test trên Docker Compose đã niêm phong 8.192 prediction của BAF-MLP
và 512 prediction của Diabetes-Logreg. Cả hai snapshot khớp SHA-256 khi đọc
lại từ MinIO, có kết quả CBPE/ATC và Evidently, và hoàn tất
`reserve(2) → commit(1) → release(1)` qua API. Prediction được chấm offline
bằng Champion của Pilot rồi nạp vào PostgreSQL để kiểm thử trực tiếp tầng
CT. Kiểm thử đồng thời trên PostgreSQL xác nhận 20 yêu cầu reserve không
thể tiêu vượt quota. Nghiệm thu Replay Engine và Evaluator của 2.A được
theo dõi ở checklist chung bên dưới.

#### Việc cần làm
1. **Bổ sung Migration cho Schema mở rộng:**
   - Thêm bảng **`CTOutboxEvent`** (Transactional Outbox cho điều phối CT).
   - Thêm trường **`previous_deployment`** và hai trạng thái **`verifying_cutover`**, **`rolled_back`** vào model `MaintenanceRun`.
2. **Evidence Window & Snapshot:**
   - Gom `PredictionRecord` theo `observed_at` trong `[start, end)` theo Project, policy và Champion; chốt cửa sổ sau grace period cho event đến muộn (event đến sau khi chốt ghi nhận riêng, không sửa snapshot đã niêm phong).
   - Tính và lưu checksum SHA-256 của snapshot cùng kết quả Evidently Drift, CBPE (chính) và ATC (đối chứng).
3. **Pool & Label Request API:**
   - Gán nhãn thuộc pool `verify`, `train` hoặc `gate` trước khi mở; enforce quy tắc nhãn thuộc pool nào chỉ được đọc ở bước tương ứng.
   - Xây API tạo `LabelRequest` và nhận `Feedback` theo Project, window, purpose và ID mẫu.
4. **Budget Ledger (Giao dịch nguyên tử):**
   - **Reserve:** Khóa quota theo episode (`held += n`), cố định danh sách mẫu được phép mở.
   - **Commit:** Ghi feedback hợp lệ, chuyển `held` → `used` và ghi `LedgerEntry`. Mỗi nhãn đã mở tính 1 đơn vị (kể cả khi kết quả dẫn tới `KEEP` hoặc `HOLD`).
   - **Release:** Giải phóng phần chưa mở khi hủy hoặc hết hạn. Từ chối feedback đến sau khi đã release.
   - **Idempotency:** Retry cùng `idempotency_key` và payload trả kết quả cũ; cùng key nhưng khác payload thì từ chối (`409 Conflict`).

### Checklist nghiệm thu Giai đoạn 2
- [x] **Replay Determinism:** Cùng manifest, seed và config sinh ra chính xác cùng cửa sổ, phân bổ pool, thứ tự yêu cầu và lịch nhãn đến trong fixture của cả hai model.
- [x] **Data Isolation:** Ma trận fixture xác minh các pool không giao nhau, mẫu được yêu cầu thuộc cửa sổ đã chốt và Evaluator giữ ground truth ngoài bundle của runner.
- [ ] **Concurrency & Ledger Invariant:** Test PostgreSQL với 20 request `reserve` đồng thời, `feedback` trùng, `feedback` quá hạn, retry sau lỗi commit → tổng `held + used` không bao giờ vượt quota và khớp chính xác với số dòng Ledger.
- [ ] **Snapshot Integrity:** Đọc lại snapshot đã chốt khớp 100% SHA-256 checksum ngay cả khi có prediction event đến muộn.

---

<a id="giai-doan-3"></a>

## Giai đoạn 3 — Policy B4, Điều phối Pipeline & Evaluation Gate (Local)

**Mục tiêu:** Hiện thực hóa bộ não ra quyết định B4 và vòng lặp điều phối khép kín trên Docker Compose từ Evidence → Retrain → Build → Evaluation Gate → Cutover/Rollback an toàn.

[Hướng dẫn vận hành CT tự động](../dev/control-plane-ct-core.md#tự-động-hóa-b4-trên-docker-compose)
bao gồm cách bật theo Project, thu feedback và truy vết Maintenance Run.
Trên Docker Compose, fixture có kiểm soát đi hết vòng đến `applied`. Gate
đo Balanced Accuracy 0,50 cho Champion và 1,00 cho Candidate. Sau cutover,
cùng URL Champion trả UUID Candidate, baseline mới được kích hoạt và runtime
cũ được dừng. Fixture dùng cửa sổ xác minh ngắn để kiểm thử. Cấu hình Pilot
vẫn áp dụng 600 giây xác minh và ngưỡng 120 giây trước rollback.
Ở lượt kiểm thử lỗi, dừng container Candidate sau cutover làm run chuyển
sang `rolled_back`. Route Champion trở lại HTTP 200 và trả UUID Version cũ.

BAF S3 chốt sáu cửa sổ, mở 797 nhãn verify và xác nhận suy giảm ở hai cửa
sổ. Ca này chỉ cấp feedback verify nên dừng ở bước thu Train/Gate. Diabetes
S5 có nhãn trễ ghi 256 nhãn verify rồi `HOLD` vì bằng chứng còn bất định.
Biến thể không feedback `HOLD` với 0 nhãn sử dụng. Các lần chạy này là
nghiệm thu hệ thống và Pilot. Benchmark RQ1 thuộc giai đoạn 4A.

### 3.1. Verification Engine & Bảng quyết định B4

- **Cách tính suy giảm:** Đo chênh lệch error rate $(e_t - e_{\text{ref}})$ giữa cửa sổ hiện tại và tập `reference` tại **đúng `decision_threshold` đang phục vụ** (tính $e_{\text{ref}}$ ở cùng ngưỡng đó).
- **Khoảng tin cậy:** Tính khoảng $[L, U]$ theo **Newcombe–Wilson** có xét sai số mẫu của cả hai tập (tránh khoảng tin cậy sụp về `0` khi số lỗi ít).
- **Hai lớp bảo vệ bổ sung:**
  1. **`min_positive_labels`** (BAF): Nếu lượt 1 chưa đủ số nhãn dương tối thiểu, không được kết luận `KEEP` mù.
  2. **Estimator disagreement:** Nếu $|\hat{e}_{\text{CBPE}} - \hat{e}_{\text{label}}| > \tau_{\text{disagree}}$, yêu cầu kiểm chứng thêm.

#### Bảng quy tắc quyết định B4

| Điều kiện đầu vào | Hành động |
| --- | --- |
| Chưa có tín hiệu drift/estimator và chưa tới lịch audit `k` | `KEEP` *(ghi lý do: tiếp tục giám sát, chưa xác nhận bằng nhãn)* |
| Đến lịch audit `k` hoặc có tín hiệu, chưa verify lượt 1 và còn quota | `REQUEST_LABELS` *(lượt 1: mở $m_1$ mẫu)* |
| Đã có bằng chứng đủ độ tin cậy và `U ≤ δ_keep` | `KEEP` *(đã xác minh chất lượng đạt)* |
| Sau lượt 1 vẫn bất định (`L ≤ δ_harm < U`), hoặc thiếu `min_positive_labels`, hoặc CBPE bất đồng (`> τ_disagree`), và còn quota | `REQUEST_LABELS` *(lượt 2: mở thêm tối đa $m_2$ mẫu)* |
| Đủ bằng chứng và `L > δ_harm`, **VÀ** đủ nhãn pool `train` + đủ quota pool `gate` | `RETRAIN` |
| Đã xác nhận suy giảm (`L > δ_harm`), nhưng thiếu nhãn `train` hoặc cần chuẩn bị quota `gate` | `HOLD` *(kèm lý do; phát yêu cầu thu nhãn train/gate nếu còn quota để xét lại)* |
| Còn bất định sau 2 lượt, thiếu feedback đến hạn, hoặc hết quota | `HOLD` *(kèm lý do và điều kiện/thời điểm xét lại)* |

> Mọi quyết định phải lưu vết: `policy_version`, `evidence_snapshot_id`, `expected_champion_id`, `round`, `reason_code`, và số nhãn sử dụng.

### 3.2. Luồng điều phối 4 bước & Bảo vệ Champion

1. **Khởi tạo & Huấn luyện (`RETRAIN` → `Candidate`):**
   - Tạo 1 logical `MaintenanceRun` và chốt snapshot/recipe. Sinh `retrain_csv` + `calibration_csv` từ snapshot đã niêm phong.
   - Ghi `CTOutboxEvent` trong cùng DB transaction để đẩy qua pipeline: `TrainingJob` → `Build/Register` → `Candidate`.
   - Mọi bước dùng `idempotency_key` (`run_id/step/attempt`), lease và runtime ID để reconciler tra cứu trạng thái thực trước khi retry; callback trùng hoặc cũ bị bỏ qua an toàn.
2. **Staging & `EvaluationGate` Runner:**
   - Khởi động Candidate ở chế độ **staging** (chưa nhận production traffic), kiểm tra readiness và smoke predict.
   - Chạy **`EvaluationGate` Runner** độc lập (Docker container trên local / Argo Workflow Pod trên K3s): đọc `gate_snapshot` và `historical holdout` từ S3, gọi **HTTP song song** tới Staging Candidate và Expected Champion trên cùng tập ID mẫu (kiểm chứng trọn vẹn stack `ServingTransformer` + `calibration.json` + model).
   - Chấm **Average Precision** (BAF) / **Balanced Accuracy** (Diabetes), kiểm tra margin thắng, guardrail Recall/FNR và Brier/calibration. Thiếu nhãn → `HOLD`; không đạt → dừng Candidate staging, giữ Champion.
3. **Cutover có kiểm soát (`verifying_cutover`):**
   - Dưới khóa Project ngay trước cutover, kiểm tra lại Champion hiện tại có khớp `expected_champion_id` không. Nếu đã bị thay đổi thủ công/bởi run khác → đánh dấu `superseded`.
   - Nếu khớp: lưu `previous_deployment`, chuyển `MaintenanceRun` sang **`verifying_cutover`**, cập nhật alias Champion & con trỏ deployment trong cùng transaction, đồng bộ cache định tuyến.
4. **Kiểm chứng sau Cutover & Rollback (`applied` / `rolled_back`):**
   - Giữ `previous_deployment` sống suốt cửa sổ kiểm chứng.
   - Nếu Candidate lỗi (readiness/probe fail) trong pha này: chỉ rollback về `previous_deployment` (chuyển run sang **`rolled_back`**) nếu Candidate vẫn là deployment đang phục vụ (tránh ghi đè lần chuyển mới hơn).
   - Nếu cửa sổ kiểm chứng đạt → dừng `previous_deployment` và chốt **`applied`**.

### Checklist nghiệm thu Giai đoạn 3
- [ ] **Parity Logic:** Quyết định của Control Plane và Replay Engine khớp 100% trên bộ fixture chung (các ca biên, thiếu lớp dương, cạn quota, nhãn trễ, trigger từ estimator).
- [x] **Local E2E Happy Path:** Fixture có kiểm soát chạy từ Evidence → Train → Build → Gate → Cutover → `applied`. BAF S3 kiểm thử suy giảm ẩn với Transformer. Diabetes S5 kiểm thử nhãn trễ, quota chặt và biến thể không feedback.
- [ ] **Safety & Failure Cases (Local):** Kiểm chứng đủ 4 tình huống: (1) Gate fail giữ Champion, (2) Candidate không ready không cutover, (3) Lỗi sau cutover tự `rolled_back` về `previous_deployment`, (4) Đổi Champion thủ công giữa chừng khiến run chuyển `superseded`.
- [ ] **Lineage:** 100% quyết định truy vết được snapshot, policy, ledger, training job, build, gate và deployment.

---

<a id="giai-doan-4"></a>

## Giai đoạn 4 — Benchmark RQ1 & Nghiệm thu AWS/K3s RQ2

### 4A. Thực nghiệm Benchmark RQ1

- Chạy đầy đủ ma trận **`S0–S5 × B0–B5`** trên cả `BAF-MLP` và `Diabetes-Logreg`, kèm ablation trên `BAF-MLP`.
- Lưu trữ đầy đủ artifact thực nghiệm: seed, manifest SHA-256, phiên bản recipe/policy, decision log, chi phí nhãn theo từng pool, chi phí compute, và độ bất định qua các seed ghép cặp.
- Tổng hợp bảng so sánh riêng cho BAF và Diabetes, nêu rõ giới hạn của môi trường replay mô phỏng.

### 4B. Nghiệm thu Hệ thống & Fault Injection RQ2 (AWS/K3s)

1. **Dựng cụm & Observability:**
   - Dựng lại cụm AWS/K3s với GitOps; xác nhận Argo Workflows (**BuildKit Rootless + Skopeo**, **Kubeflow Trainer**, **Argo EvaluationGate Pod**) hoạt động.
   - Bổ sung Prometheus metrics (**`budget_remaining`**, **`maintenance_run_state`**, **`mttr_seconds`**) và Grafana CT panels.
   - Chạy **ít nhất 1 vòng CT hoàn chỉnh** trên cụm thật từ prediction/feedback tới Candidate Gate và cutover có kiểm soát.
2. **Thực hiện 5 kịch bản Fault Injection & Đo MTTR:**

| Ca lỗi (Fault Injection) | Bằng chứng cần thu thập |
| --- | --- |
| **1. Request/Feedback trùng & Tranh chấp quota** | Ledger và counter sau replay chứng minh `held + used` luôn trong quota, mỗi nhãn chỉ tính 1 lần. |
| **2. Worker chết sau commit hoặc trước callback** | Outbox/Reconciler nối lại đúng logical run và job; có log trace `attempt` trước và sau khi phục hồi. |
| **3. Mất callback, trễ, trùng hoặc đảo thứ tự** | Reconciler tra cứu trạng thái runtime và xử lý callback bảo toàn đúng phiên bản và thứ tự bước. |
| **4. Training/Build/Gate timeout, lỗi S3 hoặc sai checksum** | Pipeline retry đúng hoặc dừng có lý do; snapshot đã chốt còn nguyên vẹn; Champion không bị ảnh hưởng. |
| **5. Đổi Champion thủ công, Gate fail, hoặc lỗi sau cutover** | Trace `expected_champion_id`, gate result và predict probe; chứng minh traffic an toàn trước cutover hoặc rollback đúng sau cutover (không ghi đè lần chuyển mới). |

3. **Mở rộng UI (`web/`):** Chỉ thực hiện cập nhật giao diện sau khi đã thu thập đủ bằng chứng nghiệm thu cho RQ1 và RQ2.

### Tiêu chí nghiệm thu cuối cùng (Giai đoạn 4)
- [ ] **0** lần vi phạm budget/quota.
- [ ] **0** logical job hoặc cập nhật deployment trùng lặp.
- [ ] **0** lần chuyển sai Champion.
- [ ] **100%** quyết định có đầy đủ lineage xuyên suốt từ evidence đến deployment.
- [ ] Đo và báo cáo đầy đủ **MTTR trung vị và p95** (kèm các ca timeout nếu có) qua Prometheus/Grafana, trạng thái DB và predict probe trên cụm AWS/K3s.
