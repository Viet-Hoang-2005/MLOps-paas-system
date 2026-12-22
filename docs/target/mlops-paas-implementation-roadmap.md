# Lộ trình triển khai Continuous Training & Self-Service MLOps PaaS (KLTN)

Tài liệu này theo dõi **toàn bộ tiến độ đã hoàn thành** và **các bước hoàn tất cuối cùng** cho đề tài Khóa luận tốt nghiệp: *Continuous Training thích ứng với Data Drift dưới ngân sách gán nhãn hạn chế*, mở rộng thành nền tảng **MLOps PaaS tự phục vụ đa người dùng**.

- **Cập nhật tiến độ:** **19/12/2026**
- **Mốc hoàn thành trong đề cương:** **25/12/2026**
- **Môi trường phát triển:** Docker Compose (`docker-compose.yml` tích hợp sẵn CT/Replay self-service, `docker-compose.rq1-replay.yml` cho đối chiếu RQ1 tĩnh) + MinIO + Redpanda + PostgreSQL
- **Môi trường Production & nghiệm thu:** AWS/K3s (`https://mlops-nids-nt114.id.vn`), Argo Workflows (Kaniko + Skopeo), Kubeflow Trainer v2, Karpenter (CPU & GPU), Prometheus/Loki/Grafana
- **Tài liệu đối chiếu:**
  - [Tổng quan mục tiêu & kết quả đạt được](mlops-paas-overview-and-progress.md)
  - [Danh mục tài liệu kỹ thuật & vận hành (`docs/dev/`)](../dev/README.md)
  - [Kiến trúc & Hợp đồng Self-Service](../dev/ct-replay-self-service-architecture.md) · [Lộ trình Self-Service (P0–P5, R1–R5)](../dev/ct-replay-self-service-roadmap.md)
  - [Hướng dẫn thực nghiệm & đối chiếu RQ1/RQ2](../dev/rq1-rq2-benchmark-guide.md)
  - [Biểu đồ kết quả](../../pictures/charts/README.md) · [Bảng số liệu](../../pictures/tables/README.md) · [Replay CLI](../../replay/README.md)

---

## Tổng quan tiến độ (đối chiếu 4 giai đoạn KLTN + Mở rộng PaaS)

```mermaid
flowchart LR
    P1["Giai đoạn 1 ✅<br/>Contract, Calibration & Pilot"] --> P2A["Giai đoạn 2A ✅<br/>Replay Engine RQ1"]
    P1 --> P2B["Giai đoạn 2B ✅<br/>Control Plane CT Core"]
    P2A --> P3["Giai đoạn 3 ✅<br/>Policy B4, Gate, K3s Wiring & CT UI"]
    P2B --> P3
    P3 --> P4A["Giai đoạn 4A ✅<br/>Benchmark RQ1 (B0-B5)"]
    P3 --> P4B["Giai đoạn 4B ✅<br/>Observability, AWS/K3s & RQ2"]
    P4A --> PSS["Mở rộng PaaS ✅<br/>Self-Service P0-P5, R1-R5 & UI"]
    P4B --> PSS
    PSS --> P4C["Giai đoạn 4C 🚧<br/>Báo cáo KLTN & Tổng duyệt Demo"]
```

| Giai đoạn | Mốc đề cương | Trạng thái | Thành quả đã hoàn thành & xác minh | Việc còn lại |
| --- | --- | --- | --- | --- |
| **GĐ1** — Contract, Calibration, Data Split & Pilot | 07/09 – 04/10 | **Hoàn thành** | `calibration.json` (Temperature & Platt Scaling), `PredictionEvent` v1 + Consumer idempotency, 4-way split + SHA-256 `DatasetSnapshot`, chuẩn hóa `train.py`, Pilot config lock v2 (`replay/pilot-config.lock.json`). | — |
| **GĐ2 (2A & 2B)** — Replay Engine & Control Plane CT Core | 05/10 – 01/11 | **Hoàn thành** | **2A:** `replay/rq1/` (`S0–S5 × B0–B5` + ATC + ablation), Evaluator tách private/public.<br>**2B:** `apps/ct/` (Evidence Window + SHA-256 snapshot, `ct_statistics.py` dùng chung, Evidently runner, LabelRequest/Feedback, Budget Ledger nguyên tử + test 20 concurrent reservations). | — |
| **GĐ3** — Policy B4, Pipeline, Gate, K3s Wiring & CT UI | 02/11 – 29/11 | **Hoàn thành** | Policy B4 (Newcombe–Wilson, `min_positive_labels`, `τ_disagree`), Outbox + Reconciler + `MaintenanceRun` (`verifying_cutover`/`rolled_back`/`applied`/`superseded`), `evaluation-gate` runner & Argo WorkflowTemplate, kiểm chứng 3 vòng CT local (`tab:ct-local`), CT Dashboard UI & merge refactor FE. | — |
| **GĐ4A** — Benchmark RQ1 (`B0–B5` + Ablation + Subgroup) | 30/11 – 16/12 | **Hoàn thành** | Chạy chính thức ma trận `2101–2103` (210/462 ô chính + 36 ô ablation = 246/630, 0 lỗi thực thi), chấm 19 Candidate ngoại tuyến (`S2/S3`), Fairlearn subgroup (Diabetes), nhập báo cáo v2 lên Web Experiments, xuất đủ 3 biểu đồ RQ1 & 6 bảng (chính + phụ lục). | — |
| **GĐ4B** — Observability, AWS/K3s & Fault Injection RQ2 | 30/11 – 16/12 | **Hoàn thành** | Bổ sung Prometheus CT metrics (`ct_budget_remaining`, `ct_maintenance_run_state`, `ct_recovery_mttr_seconds`, ...), Grafana CT/Resilience dashboard, triển khai cụm AWS/K3s thật và hoàn tất đợt `rq2-d5-r2`: **260/260 ca đạt**, **0 vi phạm / 1.740 bất biến**, xuất biểu đồ `rq2-recovery` & 2 bảng RQ2. | — |
| **Mở rộng PaaS** — CT & Replay Tự phục vụ (P0–P5, R1–R5 & UI) | 15/12 – 19/12 | **Hoàn thành** | Chuyển K3s Production sang **thuần self-service** (gỡ catalog/bundle tĩnh), chấm điểm theo Version ghim (`apps/scoring`), Evaluator đọc nhãn S3 động, Recipe Dry-run/GPU/Manual Rollback (R1), Live CT & Labeling Inbox (R2), Experiment Matrix (R3), Web Admin `/dashboard/admin` & Operator RQ2 (R4), IMDSv2/Kyverno IMDS gate (R5), kiểm chứng model thứ 3 (`bank-marketing-hgb`) và Refactor UI CT/Experiments. | — |
| **GĐ4C** — Báo cáo KLTN, Tổng duyệt & Demo bảo vệ | 19/12 – 25/12 | **Đang hoàn thiện** | Đã hoàn tất 9 sơ đồ `.drawio` chuẩn IEEE (`pictures/diagrams/`), 4 biểu đồ + 8 bảng kết quả (`pictures/charts/`, `pictures/tables/`), 18 ảnh chụp Web (`pictures/screenshots/`), dọn gọn `data/` & `docs/dev/`. | **(1)** Chạy nghiệm thu E2E 2 tài khoản mới trên K3s Production.<br>**(2)** Ghép toàn bộ hình/bảng vào bản thảo KLTN & mục Thảo luận/Giới hạn.<br>**(3)** Tổng duyệt kịch bản demo 12 phút & lưu gói bằng chứng dự phòng. |

---

<a id="giai-doan-1"></a>

## Giai đoạn 1 — Prediction Contract, Calibration, Phân tập dữ liệu & Pilot *(Đã hoàn thành)*

- **1.1. Calibration & Prediction Contract v1 (`2c7c8e74`):** Đóng gói `calibration.json` thuần số học (Temperature Scaling cho `BAF-MLP`, Platt Scaling cho `Diabetes-Logreg`), chuẩn hóa output `positive_class_probability`, `decision_threshold`, `calibration_version`, `class_mapping`, phát `PredictionEvent` v1 qua Redpanda và lưu idempotent tại Consumer PostgreSQL.
- **1.2. Phân tập 4-way & Chuẩn hóa `train.py` (`b4eb21b3`):** Phân tách `Initial Train`, `Validation + Calibration`, `Reference + Historical Holdout`, `Replay Stream` (BAF theo `month`, Diabetes theo `patient_nbr`); niêm phong `DatasetSnapshot` SHA-256 (`models/dataset_snapshot.py`); `train.py` nhận `--retrain_csv` và `--calibration_csv` dùng chung cho train đầu và CT retrain.
- **1.3. Pilot Config Lock v2 (`d3ec3584`):** Khóa cấu hình trên 3 seed Pilot (`1701–1703`) trong [pilot-config.lock.json](../../replay/pilot-config.lock.json):
  - `BAF-MLP`: window `8.192`, `audit_k = 3`, `m1/m2 = 512/512`, quota Pilot `3.072 / 550 / 990`.
  - `Diabetes-Logreg`: window `512`, `audit_k = 3`, `m1/m2 = 96/128`, quota Pilot `896 / 220 / 330`.

---

<a id="giai-doan-2"></a>

## Giai đoạn 2 — Replay Engine (2A) & Control Plane CT Core (2B) *(Đã hoàn thành)*

Hai nhánh dùng chung một nguồn thuật toán duy nhất tại [ct_statistics.py](../../services/control-plane/src/ct_statistics.py).

- **2A. Replay Engine (`3490e9f9`):** Module `replay/rq1/` phủ ma trận `S0–S5 × B0–B5` + ATC + 4 ablation BAF, tách biệt `*-public` và `*-private`, kiểm chứng 630 ô fixture và cách ly 2 container Docker.
- **2B. Control Plane CT Core (`acdd9154`):** Triển khai `apps/ct/` gồm Evidence Window + SHA-256 snapshot, Evidently runner, LabelRequest/Feedback/Evaluator token và Budget Ledger nguyên tử (`reserve → commit → release` + `Idempotency-Key`, đã kiểm thử 20 concurrent PostgreSQL reservations).

---

<a id="giai-doan-3"></a>

## Giai đoạn 3 — Policy B4, Điều phối Pipeline, Evaluation Gate, K3s Wiring & CT UI *(Đã hoàn thành)*

- **3.1. Policy B4 (`110044f6`):** Khoảng tin cậy Newcombe–Wilson 95% $[L, U]$ cho $(e_t - e_{\text{ref}})$ tại `decision_threshold`, bảo vệ bằng `min_positive_labels` và ngưỡng bất đồng $\tau_{\text{disagree}}$, trả về `KEEP`, `REQUEST_LABELS`, `HOLD` hoặc `RETRAIN`.
- **3.2. Điều phối 4 bước, Gate & Rollback (`110044f6`):** Transactional Outbox (`CTOutboxEvent`), Reconciler, `EvaluationGate` runner chấm HTTP song song Staging Candidate vs Champion, kiểm tra `expected_champion_id` dưới khóa Project (`superseded`), pha `verifying_cutover` giữ `previous_deployment` và tự động `rolled_back` khi Candidate lỗi.
  - **Kết quả kiểm chứng 3 vòng CT trên Docker local (12/12/2026 — `tab:ct-local`):**
    1. Vòng 1: Gate từ chối Candidate (`-0,1786` điểm % BA), giữ Champion.
    2. Vòng 2: Gate đạt (`+2,6590` điểm % BA), Cutover `applied`, API phục vụ Candidate.
    3. Vòng 3: Gate đạt (`+2,0840` điểm % BA), dừng container Candidate trong lúc xác minh → tự động `rolled_back`, API trả lại Champion cũ sau **177,243 s**.
- **3.3. K3s Production Wiring & CT UI (`031b0dc2`, `50a7c0dd`, PR #126):** Argo Build Workflow (`Kaniko + Skopeo`), WorkflowTemplate `evaluation-gate`, Argo Events/Sensor, static K8s validation, CT Dashboard UI và hoàn tất merge refactor kiến trúc FE.

---

<a id="giai-doan-4"></a>

## Giai đoạn 4 — Benchmark RQ1, AWS/K3s & RQ2, Mở rộng Self-Service PaaS & Báo cáo

### 4A. Kết quả Benchmark RQ1 *(Đã hoàn thành)*
- **Độ phủ (`tab:rq1-coverage`, `tab:rq1-blocked`, `tab:rq1-coverage-scenario`):** Hoàn tất **210/462 ô chính** (45,5%) và **36 ô ablation** (tổng 246/630, 0 lỗi thực thi). BAF hoàn tất `S0, S3, S4` (`S1/S2/S5` bị chặn `BLOCKED` trước khi chạy do không đạt tiêu chí dữ liệu khóa); Diabetes hoàn tất cả 6 kịch bản `S0–S5`.
- **Phát hiện & Báo sai (`rq1-detection`, `rq1-verify`, `tab:rq1-b3-b4`):**
  - `B4` đạt **0 báo sai** trên cả hai mô hình (`0/123` BAF, `0/537` Diabetes), trong khi `B3` báo sai `2/123` (BAF) và `17/537` (Diabetes).
  - Trên BAF, `B4` và `B3` cùng phát hiện `3/9` đoạn (`S3/age`), `B4` trễ hơn `0,5` cửa sổ (`4.096` dự đoán) và dùng nhiều nhãn hơn (`2,89×` trên BAF, `1,64×` trên Diabetes).
- **Ablation B4 (`tab:rq1-ablation`):** Trên `BAF S3/age`, bỏ vòng kiểm chứng thứ hai (`one-round`) làm tỷ lệ phát hiện tụt từ **3/6 xuống 0/6** dù cùng dùng 8.192 nhãn Verify/seed; tăng hạn mức `×1,5` tăng `Ready` từ `2/3` lên `3/3`.
- **Evaluation Gate (`rq1-gate`):** Cả **19/19 Candidate ngoại tuyến** (`S2/S3`) đều đạt 19/19 ở `C2–C4` nhưng trượt đúng điều kiện `C1` (`≥ +0,01`) nên được Gate chặn an toàn (tốt nhất: Diabetes `B5` đạt `+0,006688` BA, BAF `B4 ×1,5` đạt `-0,001270` AP).
- **Fairlearn Subgroup & Web Import:** Đã tích hợp schema v2 (kèm subgroup `age`, `gender`, `medical_specialty` cho Diabetes) vào `/dashboard/experiments`.

### 4B. Observability, AWS/K3s & Fault Injection RQ2 *(Đã hoàn thành)*
- **Observability:** Đã bổ sung đầy đủ Prometheus CT metrics (`ct_budget_remaining`, `ct_maintenance_run_state`, `ct_recovery_mttr_seconds`, `ct_decisions_total`, `ct_gate_evaluations_total`), Grafana CT & Resilience dashboards và pipeline log `Loki + Alloy`.
- **Kết quả đợt `rq2-d5-r2` trên AWS/K3s (15/12/2026 — `rq2-recovery`, `tab:rq2-correctness`, `tab:rq2-variants`):**
  - Thực thi đủ **5 nhóm lỗi / 19 biến thể / 260 ca chính thức** (40 ca dừng worker trên K3s + 220 ca chèn lỗi trong tiến trình).
  - **260/260 ca đạt**, **0 timeout**, **0 thất bại**, **0 vi phạm** trên **1.740 lần kiểm tra bất biến**.
  - 10 biến thể có số đo phục hồi `restored → recovered` (125 ca): 2 biến thể dừng worker K3s đạt p95 **11,09 s** (`Worker after claim`, $n=20$) và **11,08 s** (`Worker after side effect`, $n=20$).

### Mở rộng PaaS — Tổng quát hóa CT & Replay Tự phục vụ (P0–P5, R1–R5 & UI Refactor) *(Đã hoàn thành)*
Xem chi tiết tại [ct-replay-self-service-roadmap.md](../dev/ct-replay-self-service-roadmap.md) và [self-service-production-operations.md](../dev/self-service-production-operations.md):
- Hoàn tất toàn bộ **P0–P5, Stage A** và **Đợt R1–R5** (Dry-run Recipe, GPU `t4`/`a10g` trên Karpenter, Manual Rollback, Live CT & Labeling Inbox CSV, Experiment Matrix tuần tự, Web Admin `/dashboard/admin` & Operator RQ2, gỡ bỏ hoàn toàn catalog/bundle tĩnh trên K3s Production, siết IMDSv2 + Kyverno IMDS Gate).
- Kiểm chứng tổng quát hóa trên mô hình thứ 3 độc lập (`models/bank-marketing-hgb`, sai số `< 1e-9`).
- Hoàn tất **Refactor UI** cho Continuous Training (4 trụ cột `Overview | Operations | Configuration | Replay Lab`, shared `StepLine`), Experiments (`PageTabs`) và chuẩn hóa i18n/design tokens.

### 4C. Hoàn thiện Báo cáo KLTN & Tổng duyệt Bảo vệ *(Hạn 25/12/2026 — Đang triển khai)*
1. **Nghiệm thu E2E Production:** Chạy kiểm thử toàn trình trên cụm K3s (`https://mlops-nids-nt114.id.vn`) bằng tài khoản mới với `Diabetes-Logreg` và `BAF-MLP` (đã dọn sạch dữ liệu demo trong `data/`).
2. **Hoàn thiện bản thảo KLTN:** Đưa đủ 9 sơ đồ kiến trúc/luồng (`pictures/diagrams/`), 4 biểu đồ + 8 bảng (`pictures/charts/`, `pictures/tables/`) và mục **Thảo luận & Giới hạn thực nghiệm** (trung thực các giới hạn của RQ1/RQ2) vào báo cáo.
3. **Tổng duyệt demo 12 phút:** Bấm giờ kịch bản trình bày trực tiếp trên Web Production, chuẩn bị video/ảnh chụp dự phòng (`pictures/screenshots/`) và dọn tài nguyên AWS sau bảo vệ.

---

### Tiêu chí nghiệm thu cuối cùng của KLTN

- [x] **0** lần vi phạm ngân sách nhãn ($B_{\text{verify}} + B_{\text{train}} + B_{\text{gate}} \le B_{\text{total}}$) trên cả RQ1 và RQ2 (đã xác minh qua 1.740 lần kiểm tra bất biến).
- [x] **0** logical job hoặc cập nhật deployment trùng lặp dưới retry, mất callback và crash worker.
- [x] **0** lần chuyển sai Champion; Candidate fail / `HOLD` / crash-loop không làm hỏng Champion đang phục vụ.
- [x] **100%** quyết định có đầy đủ lineage xuyên suốt (Evidence Snapshot → Policy → Label Ledger → Training/Build/Gate → Deployment).
- [x] Hoàn tất bảng so sánh **`S0–S5 × B0–B5`** trên tập Benchmark (`2101–2103`) cho **BAF-MLP** (kèm 4 ablation) và **Diabetes-Logreg** (kèm Fairlearn subgroup) cùng đánh giá 19 Candidate ngoại tuyến qua Gate. *(Lưu ý giới hạn: 0/19 Candidate đạt C1 trên benchmark nên phục hồi sau cập nhật được chứng minh bằng 3 vòng CT chức năng trên Docker local.)*
- [x] Có Prometheus CT metrics, Grafana CT & Resilience Dashboard, cụm AWS/K3s vận hành thuần self-service và báo cáo **MTTR trung vị + p95** cho đủ **5 nhóm lỗi (19 biến thể, 260 ca)**.
- [ ] Hoàn tất bản nộp báo cáo KLTN cuối cùng, slide bảo vệ và buổi tổng duyệt demo 12 phút trước **25/12/2026**.
