# Continuous Training dưới ngân sách gán nhãn hạn chế

Tài liệu này là bản tóm tắt định hướng, kiến trúc mục tiêu và hiện trạng nền tảng **MLOps PaaS** cho Khóa luận tốt nghiệp (KLTN). Để xem chi tiết từng giai đoạn triển khai, kết quả nghiệm thu và kế hoạch hoàn tất bảo vệ, xem [Lộ trình triển khai chi tiết](mlops-paas-implementation-roadmap.md).

- **Cập nhật hiện trạng:** **19/12/2026**
- **Mốc hoàn thành trong đề cương:** **25/12/2026**
- **Tài liệu kỹ thuật & kết quả liên quan:**
  - [Tài liệu kỹ thuật Self-Service & Vận hành K3s](../dev/README.md)
  - [Bộ biểu đồ kết quả thực nghiệm](../../pictures/charts/README.md) · [Bộ bảng số liệu thực nghiệm](../../pictures/tables/README.md)
  - [Sơ đồ kiến trúc tổng quan & luồng nghiệp vụ](../../pictures/diagrams/mlops-paas-system-overview.drawio)

---

## 1. Bài toán, Câu hỏi nghiên cứu & Phạm vi

Trong vận hành mô hình ML thực tế, **Drift** là sự thay đổi phân phối đầu vào/dự đoán, còn **Degradation** là sự suy giảm chất lượng thực tế đo bằng nhãn thật. Vì nhãn thật (ground truth) thường đến trễ và tốn chi phí gán nhãn, hệ thống không thể mở nhãn toàn bộ mà phải quyết định **khi nào cần mở nhãn kiểm chứng**, **khi nào giữ Champion**, và **khi nào retrain** dưới một **ngân sách nhãn hữu hạn** (chia theo pool: `verify`, `train`, `gate`).

### Hai câu hỏi nghiên cứu (Research Questions)

1. **RQ1 — Chất lượng và chi phí nhãn:**
   Với cùng hạn mức nhãn và quy trình tái huấn luyện, chính sách **B4** (audit định kỳ + kiểm chứng hai lượt bằng nhãn thật) phát hiện suy giảm và phục hồi chất lượng tốt hơn các đối chứng (`B0–B3`, đối chiếu `B5` oracle) như thế nào?
   - *Chỉ số đo:* Tỷ lệ phát hiện / bỏ sót suy giảm (detection / missed degradation), tỷ lệ báo sai (false trigger), tổng số nhãn đã mở theo từng pool (`verify`/`train`/`gate`), độ trễ phát hiện, kết quả Evaluation Gate và khả năng phục hồi chất lượng.
2. **RQ2 — Độ tin cậy và phục hồi hệ thống:**
   Khi worker, workflow, callback hoặc storage gặp lỗi, vòng lặp Continuous Training (CT) có giữ đúng quota, tránh tạo job trùng và bảo vệ Champion đang phục vụ hay không?
   - *Chỉ số đo:* Thời gian phục hồi trung vị/p95 (**MTTR** — khoảng `restored → recovered`), số vi phạm budget (`0`), số job logic trùng (`0`), số lần chuyển sai Champion (`0`).
   - *Môi trường nghiệm thu:* Cụm **AWS/K3s** với **Argo Workflows**, **Kubeflow Trainer v2** và **Karpenter**.

### Phạm vi đề tài & Mở rộng Self-Service PaaS

- **Trong phạm vi KLTN:** Bài toán phân loại nhị phân trên dữ liệu dạng bảng (`BAF-MLP` và `Diabetes-Logreg`); vòng lặp khép kín từ Inference → Evidence → Drift/Estimator → Verification → Budget Ledger → Retrain → Build → Evaluation Gate → Cutover/Rollback.
- **Mở rộng tổng quát hóa PaaS (Đã hoàn thiện sau Đợt 5):** Tổng quát hóa toàn bộ quy trình CT & Replay thành dịch vụ **tự phục vụ đa người dùng (Self-Service PaaS)** trên trình duyệt (upload CSV, cấu hình Revision bất biến, Baseline, chấm điểm qua Model Server thực, Replay/Matrix, Live CT & Labeling Inbox, Web Admin `/dashboard/admin`), kiểm chứng bổ sung trên mô hình thứ 3 độc lập (`Bank Marketing HistGradientBoosting`).
- **Ngoài phạm vi:** LLM, incremental/online learning, pseudo-labeling, tối ưu siêu tham số động (dynamic HPO), huấn luyện đa GPU phân tán, HA đa vùng (multi-region), và fairness như một RQ độc lập.

---

## 2. Kiến trúc mục tiêu

```mermaid
flowchart TD
    P["Serving Live / Dataset Replay (Pinned Scoring)"] --> E["Evidence Window (theo observed_at)"]
    E --> Q["Evidently Drift + CBPE (chính) / ATC (đối chứng)"]
    Q --> B["Policy B4: Audit + Verification 2 lượt"]
    B <-->|"Reserve / Commit / Release nhãn"| L["Budget Ledger (verify, train, gate)"]
    B <-->|"Live Inbox / Evaluator S3 động"| F["Feedback & Ground Truth"]
    B -->|"RETRAIN"| T["TrainingRecipe → Kubeflow TrainJob → Kaniko + Skopeo → Candidate"]
    L -->|"Nhãn pool gate"| G["Evaluation Gate Runner (HTTP Staging vs Champion)"]
    T --> G
    G -->|"Đạt gate & khớp Expected Champion"| C["Cutover: verifying_cutover (giữ previous_deployment)"]
    G -->|"Fail hoặc HOLD"| H["Giữ Champion hiện tại"]
    C -->|"Smoke/probe lỗi hoặc Manual Rollback"| R["Rollback → rolled_back"]
    C -->|"Cửa sổ kiểm chứng đạt"| A["Hoàn tất → applied"]
```

### Bốn trụ cột kỹ thuật

1. **Prediction, Telemetry & Evidence:**
   - Serving (`deep-learning-serving`, `machine-learning-serving`) nạp `calibration.json` để hiệu chuẩn xác suất và áp dụng `decision_threshold`.
   - Model Server phát sự kiện dự đoán (`PredictionEvent` v1) qua **Redpanda**; Consumer lưu vào PostgreSQL (`PredictionRecord`); Control Plane gom thành **Evidence Window** và chốt **DatasetSnapshot** bất biến kèm SHA-256 checksum.
   - Chế độ **Dataset Replay / Baseline** chấm theo lô qua route nội bộ `POST /internal/scoring/model-versions/{id}/predict-batch` (`apps/scoring`), tách biệt hoàn toàn khỏi Redpanda và monitoring live.
2. **Verification & Policy (B4):**
   - **Evidently** phát hiện input/prediction drift; **CBPE** làm estimator chính ước lượng tỷ lệ lỗi (kèm **ATC** làm đối chứng).
   - **B4** kết hợp audit định kỳ mỗi `k` cửa sổ và kiểm chứng tối đa 2 lượt bằng nhãn thật, dùng khoảng tin cậy **Newcombe–Wilson** cho hiệu tỷ lệ lỗi $(e_t - e_{\text{ref}})$ tại `decision_threshold` hiện hành. Kết quả trả về một trong 4 quyết định: `KEEP`, `REQUEST_LABELS`, `HOLD`, hoặc `RETRAIN`.
3. **Điều phối, Tự phục vụ & Bảo vệ Champion:**
   - Control Plane (`apps/ct`, `apps/ctconfig`, `apps/experiments`) quản lý Revision bất biến, state machine, quota/ledger, `CTOutboxEvent` (Transactional Outbox), `ReplayMatrix`, Live Labeling Inbox và Web Admin (`/dashboard/admin`).
   - Production chạy thuần Self-Service trên **AWS/K3s** với **Argo Workflows**, **Kaniko + Skopeo** cho build/push Harbor, **Kubeflow Trainer v2** trên **Karpenter** (`training-cpu` & `training-gpu`), bảo vệ cô lập bằng **PSS `restricted`**, **Kyverno IMDS Gate** và **IMDSv2**.
   - **EvaluationGate** chạy qua runner độc lập (Argo Pod trên K3s / Docker container local), gọi HTTP song song tới Staging Candidate và Expected Champion trên `gate_snapshot` + `historical holdout`.
   - Cutover chuyển qua `verifying_cutover`, giữ `previous_deployment`, tự động `rolled_back` nếu Candidate lỗi và hỗ trợ **Manual Rollback** ở cả `verifying_cutover` lẫn `applied`.
4. **Thực nghiệm & Quan sát (Observability):**
   - **Replay Evaluator (`--self-service`)** đọc nhãn kín động từ S3 qua presigned GET ngắn hạn có ký HMAC, che ground truth khỏi worker ra quyết định và cấp nhãn đúng theo ngân sách.
   - **Prometheus, Loki + Alloy & Grafana** theo dõi trực tiếp `ct_budget_remaining`, `ct_maintenance_run_state`, `ct_recovery_mttr_seconds`, `ct_decisions_total`, `ct_gate_evaluations_total` và log toàn bộ workflow.

---

## 3. Các Case Study thực nghiệm & Mô hình kiểm chứng

Hai case study KLTN chạy ma trận **`S0–S5 × B0–B5`**; riêng `BAF-MLP` chạy thêm 4 biến thể ablation (`no-audit`, `one-round`, `quota-half`, `quota-one-half`). Ngoài ra, mô hình thứ 3 (`Bank Marketing HGB`) dùng để nghiệm thu tổng quát hóa Self-Service PaaS (không gộp vào số liệu KLTN); `NIDS/CICIDS2017` (multiclass) giữ ngoài phạm vi CT.

| Tiêu chí | **BAF-MLP** (Case chính) | **Diabetes-Logreg** (Case phụ — chuyển miền) | **Bank Marketing HGB** (Nghiệm thu PaaS) |
| --- | --- | --- | --- |
| **Mô hình & Đặc thù** | PyTorch MLP + Transformer; bài toán gian lận hiếm, có thứ tự thời gian theo `month` | Scikit-learn Logistic Regression (`class_weight="balanced"`); dữ liệu y tế | Scikit-learn `HistGradientBoostingClassifier` + `OneHotEncoder`; dịch chuyển tự nhiên theo thời gian |
| **Chia tập dữ liệu** | Theo `month`: `0–3` (Initial Train), `4` (Val + Cal), `5` (Ref + Holdout), `6–7` (Replay) | 6 tập tách biệt theo `patient_nbr` | Băm xác định (`stable_hash`) 6 tập trên 41.188 dòng |
| **Hiệu chuẩn xác suất** | **Temperature Scaling** (`calibration.json`) | **Platt Scaling** (`calibration.json`) | **Platt Scaling** trên `decision_function` (`calibration.json`) |
| **Metric chính tại Gate** | **Average Precision (PR-AUC)** | **Balanced Accuracy** | **Balanced Accuracy / PR-AUC** |
| **Metric theo dõi thêm** | Recall, FNR, FPR, Brier score, nhãn fraud | ROC-AUC, Recall, FNR, Brier score, Fairlearn subgroup | ROC-AUC, Brier score, prediction parity `< 1e-9` |

---

## 4. Các quyết định kỹ thuật đã chốt (Architectural Lock-in)

| Hạng mục | Quyết định đã chốt & Đã triển khai |
| --- | --- |
| **1. Calibration & Đóng gói** | Lưu tham số hiệu chuẩn số học + `calibration_version` trong **`calibration.json`** (không nhúng custom class vào `.pt`/`.skops`). Serving tự hậu xử lý Temperature Scaling (`BAF-MLP`) và Platt Scaling (`Diabetes-Logreg`, `Bank Marketing HGB`). |
| **2. Công thức Verification (`B4`)** | Khoảng tin cậy **Newcombe–Wilson 95%** $[L, U]$ cho hiệu tỷ lệ lỗi $(e_t - e_{\text{ref}})$ tại `decision_threshold` đang phục vụ, kèm `min_positive_labels` và ngưỡng bất đồng $\|\hat{e}_{\text{CBPE}} - \hat{e}_{\text{label}}\| > \tau_{\text{disagree}}$. |
| **3. Contract Event & Schema** | `PredictionEvent` v1 truyền đủ `positive_class_probability`, `decision_threshold`, `calibration_version`, `class_mapping`. `apps/ct`, `apps/ctconfig`, `apps/scoring`, `apps/experiments` quản lý Outbox, `previous_deployment`, `verifying_cutover`, `rolled_back`, `ConfigRevision`, `ScoringSession` và `ReplayMatrix`. |
| **4. Interface `train.py` & Gate** | `train.py` nhận `--retrain_csv` và `--calibration_csv` dùng chung cho Initial Train và CT Retrain. `EvaluationGate` chạy runner độc lập chấm HTTP song song Staging Candidate và Champion. |
| **5. Kịch bản `S0–S5` & Hai đồng hồ** | Khóa tách biệt đồng hồ mô phỏng (`event_clock`, `label_clock`) với đồng hồ hệ thống (`wall_clock`). Kịch bản `S0–S5` khóa tại `replay/pilot-config.lock.json` và `replay/demo-protocol-v2.json`. |
| **6. Observability, Build & Cô lập** | Prometheus/Grafana CT & Resilience dashboards; Argo Build dùng **Kaniko + Skopeo**; cô lập tenant bằng PSS `restricted`, NetworkPolicy, Kyverno IMDS Gate và IMDSv2. |

---

## 5. Tóm tắt Trạng thái & Kết quả Đạt được (19/12/2026)

| Hạng mục | Trạng thái | Tóm tắt kết quả đã xác minh |
| --- | --- | --- |
| **Thực nghiệm RQ1** | **Hoàn tất** | Hoàn tất **210/462 ô chính** (45,5%) + **36 ô ablation** (tổng 246/630, các ô còn lại `BLOCKED` do tiêu chí dữ liệu, 0 lỗi thực thi). `B4` đạt **0 báo sai** (`0/123` BAF, `0/537` Diabetes), phát hiện `3/9` đoạn BAF (cùng `B3`, bỏ vòng 2 giảm về `0/6`). 19/19 Candidate ngoại tuyến đều bị Gate chặn đúng tại C1 (`< +0,01`), đạt 19/19 ở C2–C4. |
| **Thực nghiệm RQ2** | **Hoàn tất** | Đợt `rq2-d5-r2` (15/12/2026) trên K3s: **260/260 ca đạt** qua 19 biến thể (5 nhóm lỗi), **0 timeout**, **0 thất bại**, **0 vi phạm** trên **1.740 lần kiểm tra bất biến**. Hai biến thể dừng worker trên K3s có p95 (`restored → recovered`) lần lượt **11,09 s** và **11,08 s**. |
| **Kiểm chứng chức năng CT** | **Hoàn tất** | 3 vòng CT end-to-end trên Docker local (`Diabetes-Logreg`) xác nhận đủ 3 nhánh: Gate từ chối (`-0,1786` điểm % BA), Cutover `applied` (`+2,6590` điểm %), và tự động `rolled_back` khi dừng Candidate (API trả lại Champion cũ sau **177,243 s**). |
| **Self-Service PaaS (P0–P5, R1–R5)** | **Hoàn tất** | Production K3s đã chuyển sang thuần self-service (gỡ catalog tĩnh & static bundle mounts), bật GPU Karpenter, Live CT & Labeling Inbox, Experiment Matrix, Web Admin `/dashboard/admin` và hoàn tất refactor UI CT/Experiments. |
| **Báo cáo & Tổng duyệt bảo vệ** | **Đang hoàn thiện** | Đã xuất đủ 9 sơ đồ kiến trúc/luồng (`.drawio`), 4 biểu đồ + 8 bảng kết quả (`pictures/charts/`, `pictures/tables/`) và 18 ảnh chụp giao diện; đang hoàn thiện bản thảo báo cáo và tổng duyệt demo trước 25/12/2026. |
