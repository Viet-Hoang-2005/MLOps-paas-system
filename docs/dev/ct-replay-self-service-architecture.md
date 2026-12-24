# Kiến trúc & Hợp đồng Kỹ thuật: CT và Replay Tự phục vụ (Self-Service PaaS)

Tài liệu này tổng hợp và cập nhật toàn bộ đặc tả kiến trúc, hợp đồng schema/API, cơ chế chạy cô lập và bảo mật của phân hệ **Continuous Training (CT)**, **Dataset Replay**, **Experiment Matrix**, **Web Admin** và **Operator RQ2** (gộp từ `ct-replay-self-service-p0-contracts.md`, `self-service-configuration.md`, `self-service-scoring.md`, `self-service-evaluator.md`, `self-service-replay.md`, `self-service-p4.md`, `self-service-tenant-isolation.md` và cập nhật theo tiến độ sau Đợt R1–R5).

---

## 1. Phạm vi & Nguyên tắc kiến trúc

- **Phạm vi mô hình:** Phân loại nhị phân (*Binary Classification*) trên dữ liệu dạng bảng, hỗ trợ `sklearn`, `pytorch` và Transformer tùy chọn.
- **Modular Monolith:**
  - `registry`: sở hữu hợp đồng `ModelVersion`, `VersionArtifact` (schema, class mapping, calibration, threshold).
  - `training`: sở hữu Training Workspace, snapshot mã nguồn và `TrainingJob` (Docker local / Kubeflow Trainer v2 trên Karpenter).
  - `catalog`: sở hữu `Dataset` upload theo Project (presigned S3, validation, split, private labels).
  - `ct` & `ctconfig`: sở hữu `ConfigRevision` (bất biến), `MaintenancePolicy`, `LabelBudget`, `TrainingRecipe`, `Baseline`, `EvidenceWindow`, `MaintenanceRun` và Live Labeling Inbox.
  - `scoring`: sở hữu `ScoringSession` và `ScoredSample` chấm theo Version ghim qua route nội bộ.
  - `experiments`: sở hữu `ReplayScenario`, `ReplaySession`, `ReplayMatrix`, `ReplayPlan`, báo cáo tự động, Benchmark RQ1 và Resilience RQ2.
- **Phân tách lưu trữ:**
  - **PostgreSQL:** chủ sở hữu, trạng thái, revision, quan hệ, checksum, quota, retention, audit log.
  - **Amazon S3 / MinIO:** dataset, snapshot, nhãn riêng, recipe, manifest, drift report dưới tiền tố `users/<tenant>/models/<project>/...`.
  - **Redis HA (Sentinel):** hàng đợi Celery, lock phối hợp runtime, KEDA autoscaling.
  - **Kubernetes ConfigMap / Secret / GitOps:** cấu hình dùng chung của nền tảng; tạo Project/Dataset/Policy/Scenario mới **không** sinh ConfigMap/Secret/IAM/PR hay restart Pod.

---

## 2. Hợp đồng Schema v1 & Validator dùng chung

Tất cả cấu hình người dùng đều qua một đường kiểm định duy nhất (`services/control-plane/src/common/contracts/validator.py`), dùng chung cho cả Form UI và JSON editor/import.

| Schema (`schemas/v1/`) | `kind` | Vai trò |
| --- | --- | --- |
| `dataset.schema.json` | `dataset` | Ánh xạ CSV: feature, nhãn, nhóm, đồng hồ sự kiện, split (`initial_train`, `validation`, `calibration`, `reference`, `historical_holdout`, `replay`). |
| `policy.schema.json` | `ct.policy` | Một revision policy B4: cửa sổ, audit, ngưỡng (`delta_keep`, `delta_harm`, `tau_disagree`), retrain, gate (`C1–C4`), `label_budget`, `compute_budget`, `cutover.mode`. |
| `recipe.schema.json` | `training.recipe` | Hợp đồng input/output của `TrainingJob`, `flavor`, `cpu_profile` (`small`/`medium`/`large`) và tùy chọn `accelerator` (`none`/`gpu` + `t4`/`a10g` khi bật `TRAINING_GPU_ENABLED`). |
| `scenario.schema.json` | `replay.scenario` | Một kịch bản Replay: ghim Version/Revision/Dataset, hai đồng hồ mô phỏng, nhịp, giới hạn, `execution_mode` (`record_only` hoặc `candidate_only`). |
| `report.schema.json` | `replay.report` | Báo cáo chuẩn hóa sinh tự động sau mỗi phiên (không upload). |
| `api.schema.json` / `common.schema.json` | — | DTO P1–P3 và kiểu dùng chung (`uuid`, `sha256`, `filename`, `issue`, `blocked_feature`). |

**Bảo mật đầu vào (2 lớp):**
1. **Từ vựng đóng:** `additionalProperties: false`, chỉ chấp nhận UUID/SHA-256/`identifier`/`filename` phẳng (không có `/`, `\`, `..`, thư mục con).
2. **Quét nội dung (`forbidden_*`):** chặn `forbidden_secret` (`AKIA…`, private key, JWT, Bearer), `forbidden_uri` (`s3://`, `http://`, `file:`), `forbidden_path`, và `forbidden_command`.
3. **Bảng điều kiện (`conditions.py`):** thiếu đầu vào nào chỉ chặn đúng tính năng cần nó (`replay`, `quality`, `decision`, `retrain`, `gate`, `cutover`); cho phép chạy Replay `record_only` mà không cần `recipe` hay quyền deploy.

---

## 3. Hai đồng hồ & Revision bất biến

### 3.1. Quy tắc hai đồng hồ
- **Đồng hồ mô phỏng (*event clock* & *label clock*):** quy định vị trí mẫu trên trục thời gian (`observed_at`), thời điểm nhãn khả dụng (`available_at`), cầu nối qua `pace.window_wall_seconds`: `tick = window.end + floor(elapsed_wall × window_size / window_seconds)`. Thời điểm kết thúc mô phỏng phải ở quá khứ (`event_time_in_future`).
- **Đồng hồ hệ thống (*wall clock*):** dùng cho deadline thực, hạn mức compute, thời gian chạy, hết hạn upload/token và chế độ CT Live (dùng 1 đồng hồ thực).

### 3.2. Ba lớp vòng đời & `Run again`
- **Lớp Ý định (Bất biến):** `ConfigRevision` (`draft → validated → published → superseded`) và `Dataset` (`uploading → validating → ready`). Revision `published`/`superseded` không thể sửa (`409 revision_immutable`); muốn sửa phải copy sang `draft` mới (`parent_revision_id`). Export để trống các ô ghim (`null`), khi import sang Project khác bắt buộc ánh xạ lại.
- **Lớp Thực thi (Riêng mỗi phiên):** `ReplaySession` (8 trạng thái: `ready`, `running`, `pausing`, `paused`, `stopping`, `stopped`, `completed`, `failed`) tạo mới `MaintenancePolicy` thực thi, `episode_key = replay-<session_id>`, `LabelBudget` riêng và định danh mẫu `PredictionRecord.public_id = uuid5(session.public_id, sample_key)`.
- **Idempotency & Concurrency:** Mọi lệnh tạo/publish/action ghi nhận `Idempotency-Key` (cùng khóa khác body → `409 idempotency_conflict`), `PUT` bắt buộc `expected_version` (`409 version_conflict`), mỗi Project chỉ có tối đa **1 phiên Replay đang hoạt động** (`one_active_replay_per_project`).

---

## 4. Chấm điểm theo Version ghim (`apps.scoring`)

Nền chung cho **Baseline (P2)** và **Replay (P3)**, hoàn toàn tách khỏi luồng predict live và Redpanda.

- **Route nội bộ (không expose qua Ingress công khai):** `POST /internal/scoring/model-versions/{version_id}/predict-batch` trên `model-server`.
  - Xác thực bằng header `X-Service-Token` khớp `SCORING_SERVICE_TOKEN` (chỉ cấp cho `celery-worker` và `model-server`).
  - Tham số: `scope` (`replay` | `baseline`), `project_id`, `batch_id`, `max_concurrency` (1–8), `items` (1–1000).
  - Model-server đối chiếu `MODEL_VERSION_ID` thực tế của Pod trả lời; sai khớp trả `409 version_mismatch`.
  - Không phát sự kiện Redpanda, không cộng vào metric live (`paas_predictions_total`).
- **Kỷ luật khóa & Checkpoint (`ScoringSession`, `ScoredSample`):**
  - `claim` lấy lease ngắn không khóa Project → chấm HTTP ngoài DB lock → `commit` dùng `project_lock` (`FOR NO KEY UPDATE`), kiểm tra lại quyền, lease, `cursor`, trạng thái Project/Version rồi mới ghi `ScoredSample`.
  - Mất worker: `scan_scoring` (Celery Beat mỗi 30s) nhận lại phiên từ `cursor` sau khi hết lease.
  - Dữ liệu `PredictionRecord` gắn `replay_session_id` bị loại khỏi mọi selector live và Evidently live SQL.

---

## 5. Giao nhãn động qua Replay Evaluator (`session-v1`)

Evaluator (`replay/ct_evaluator.py`) chạy bằng lệnh `python -m replay.ct_evaluator --self-service` (trên Production K3s chỉ chạy chế độ self-service, không còn mount bundle tĩnh).

- **Nhãn riêng (Private Labels):** Khi Dataset đạt `ready`, Control Plane xuất UTF-8 CSV `sample_id,label,label_time` tại `users/<tenant>/models/<project>/datasets/<snapshot>/private/labels-<sha256>.csv` (ẩn hoàn toàn khỏi Dataset API và trình duyệt).
- **Ký yêu cầu & Cấp quyền ngắn hạn:**
  - Worker gọi `POST /deliver` với chữ ký `X-Replay-Signature` (HMAC-SHA256 dùng `RQ1_REPLAY_EVALUATOR_KEY`) kèm `mode: "session-v1"`, danh sách `items` (`item_id`, `session_sample_id`, `source_sample_id`), `labels_sha256` và presigned S3 GET sống tối đa 60 giây.
  - Evaluator tải về `/tmp` (`emptyDir` 2 GiB, trần 512 MiB/slot, tối đa 4 slot đồng thời), xác minh đúng `labels_sha256` trước khi gửi nhãn về `POST /internal/ct/label-requests/{request}/feedback/` kèm `Idempotency-Key: replay:{item_id}`.
  - Mất token trong RAM sau restart Pod: Evaluator trả `428`, Control Plane tự cấp lại bearer token và thử lại.

---

## 6. Candidate Pipeline, Dry-run, Gate & Cutover (P4 + Đợt R1)

### 6.1. TrainingRecipe & Dry-run (R1)
- Route `/api/projects/{project_id}/ct/configurations/recipes/` cho phép đóng băng recipe từ Workspace Training Job (`workspace.snapshot_id`) hoặc recipe mẫu built-in.
- Hỗ trợ chọn `flavor` (`sklearn`/`pytorch`), `cpu_profile` (`small`/`medium`/`large`) và tùy chọn GPU (`t4`/`a10g`) khi `TRAINING_GPU_ENABLED=true`.
- **Cơ chế Dry-run 2 bước:**
  1. *Validate recipe tức thì (không tốn compute):* kiểm tra JSON schema, giải nén snapshot zip, đối chiếu `feature_order` với dataset snapshot, kiểm tra đủ output roles (`model`, `calibration`, `input_schema`, `label_mapping`, `transformer` tùy chọn).
  2. *Dry-run Training Job (tùy chọn chạy thật):* gửi 1 `TrainingJob` độc lập giới hạn runtime ngắn để xác nhận script xuất đủ artifact trước khi gắn vào policy.

### 6.2. Thực thi trên Argo (K3s) & Guards
- `ct/recipes.py::enabled` yêu cầu đồng nhất 1 backend cho cả 4 bước (`docker` ở local, hoặc `argo` + `ARGO_CT_GATE_WEBHOOK_URL` trên K3s):
  - **Training:** `ArgoTrainingBackend` tạo Kubeflow `TrainJob` trên Karpenter (`training-cpu` hoặc `training-gpu`).
  - **Build:** Kaniko build image và push Harbor tag `:vN` + digest.
  - **Staging:** Deploy Candidate thành Deployment + ClusterIP Service riêng (`deploy-<uuid>-svc`) trong `mlops-paas-serving` (không có URL công khai).
  - **Evaluation Gate:** Argo Workflow (`ct/argo_gate.py`) chấm song song Champion và Candidate trên tập Gate + Historical Holdout, kiểm tra `C1–C4`.
- **Guards chống quá tải:** Giới hạn 1 heavy job Candidate đồng thời toàn cụm (`heavy_job_quota_exceeded`), chặn trùng training khác (`training_concurrency_exceeded`), giới hạn `compute_budget` theo policy và quota tuần theo tenant.

### 6.3. Cutover & Manual Rollback (R1)
- Chế độ `cutover.mode`: `stop_at_candidate` (mặc định Replay), `manual_approval` (duyệt tay qua `/approve/` hoặc `/reject/`), và `automatic` (chỉ CT Live khi có quyền `ct.auto_cutover`).
- **Manual Rollback hỗ trợ cả 2 trạng thái:**
  - Khi đang `verifying_cutover` (Champion cũ vẫn đang chạy): chuyển traffic về ngay lập tức, dừng Candidate và đánh dấu `rolled_back`.
  - Khi đã `applied` (Champion cũ đã thu hồi): kích hoạt rollout lại `previous_deployment.version` làm Champion qua luồng triển khai chuẩn.

---

## 7. Live CT, Labeling Inbox, Experiment Matrix & Web Admin (Đợt R2–R4)

### 7.1. Live CT & Live Labeling Inbox (Đợt R2)
- **Kích hoạt Live CT:** Chuyển `ConfigRevision` đã publish (kèm Baseline `ready`) sang theo dõi traffic thật. Mặc định dùng `manual_approval`; chọn `automatic` yêu cầu quyền `ct.auto_cutover` (ghi `cutover_source: "automatic"` vào `run.recipe`).
- **An toàn khi đổi Champion thủ công:** Nếu Champion thay đổi ngoài luồng cutover CT, `_sync_ct_champion()` tự đánh dấu `baseline = stale` **và tự tắt (`is_active = False`)** `MaintenancePolicy` live đang chạy, yêu cầu tính lại Baseline trước khi bật lại.
- **Live Labeling Inbox:** Cho phép gán nhãn trực tiếp từng dòng hoặc **Upload CSV Feedback** (kèm nút tải CSV mẫu chứa sẵn `prediction_id` đang chờ), tự chuẩn hóa cả khóa `"0"/"1"` lẫn tên lớp trong `class_mapping`, kiểm tra trùng/quá hạn và cập nhật ledger nguyên tử.

### 7.2. Experiment Matrix & Compare Runs (Đợt R3)
- **Bộ điều phối tuần tự (`ReplayMatrix`):** Giữ nguyên ràng buộc `one_active_replay_per_project`, tự động tạo và chạy tuần tự từng cell (`policy × scenario × seed`) qua Celery reconciler. Hỗ trợ `Start`, `Pause` (dừng sau cell hiện tại), `Resume`, `Stop`, `Retry failed`; 1 cell lỗi không làm dừng các cell còn lại.
- **Trần số lượt (`ReplayPlan.max_matrix_cells`):** Mặc định 18 cell cho gói `self-service`, kiểm tra cộng dồn windows, predictions, vCPU-seconds trước khi tạo ma trận.
- **Giao diện Web:** Tích hợp trong `ContinuousTrainingPage` (4 trụ cột `Overview | Operations | Configuration | Replay Lab`, trong `Replay Lab` có `Single Replay | Experiment Matrix | Compare Runs`), hỗ trợ tạo nhanh draft từ RQ1 Template (`rq1-v1`).

### 7.3. Web Admin & Operator RQ2 (Đợt R4)
- **Phân quyền 2 lớp:**
  - `is_staff` (Platform Admin): truy cập `/dashboard/admin` với 4 tab: **Plans & Quotas** (`ReplayPlan`, `ReplayPlanAssignment`), **Users & Permissions**, **Retention Policy** (`PlatformRetentionPolicy` singleton với Dry-run Preview & Run Cleanup, mặc định 90 ngày session/matrix, 24h upload dở, 365 ngày audit log), và **Audit Log**.
  - `experiments.run_resilience` (Operator RQ2): mở bảng điều khiển chạy RQ2 Fault Injection ngay trên `/dashboard/experiments/resilience`, **chỉ bật khi `RQ2_OPERATOR_WEB_ENABLED=true`** (mặc định `false` trên Production).

---

## 8. Cô lập đa Tenant & Bảo mật hạ tầng (P5 + Đợt R5)

- **Cách ly ứng dụng:** Mọi API đối tượng riêng của tài khoản khác đều trả `404` (không lộ tồn tại). Ngân sách nhãn, hạn mức compute, `ScoringSession`, `Dataset` và `ReplaySession` tách biệt hoàn toàn giữa các chủ Project.
- **Cách ly Pod workload không tin cậy:**
  - `mlops-paas-training`: Pod Security Standard `restricted`, `ResourceQuota` 20 pod, `NetworkPolicy` chặn `169.254.169.254` và IP nội bộ, `automountServiceAccountToken: false`.
  - **Kyverno IMDS Gate (`ClusterPolicy/inject-imds-gate`):** chèn `initContainer` BusyBox ghim digest vào mọi Pod mới ở `mlops-paas-serving`, `mlops-paas-training`, `mlops-paas-execution`, chỉ cho phép container chính chạy sau khi 3 lần kết nối TCP liên tiếp tới IMDS thất bại (chống race condition 2–4s khi NetworkPolicy mới áp dụng).
- **Siết hạ tầng AWS (Terraform):**
  - Bắt buộc **IMDSv2** (`http_tokens = "required"`) trên cả `master_node` (`hop_limit = 1`), static `worker_nodes` (`worker_imds_hop_limit = 2`, sẵn sàng hạ xuống 1 khi chuyển Pod-level credentials) và Karpenter nodes (`hop_limit = 1`).
  - Siết `worker_secrets_policy` xuống đúng ARN prefix `mlops-paas*`; tạo IAM policy phạm vi hẹp cho Evaluator (`mlops-evaluator-labels-policy`, chỉ `s3:GetObject` trên prefix dữ liệu nhãn).

## Quyền inference và quyền CT

Access Mode quy định xác thực cho endpoint dự đoán. Chủ sở hữu Project Public hoặc Private sử dụng CT theo Django permissions, quyền trong Service Plan và cấu hình runtime.

| Quyền trong Plan | Phạm vi |
| --- | --- |
| `live_ct_enabled` | Kích hoạt Live CT và xử lý bằng chứng từ serving |
| `replay_enabled` | Tạo và điều khiển Replay, bao gồm Experiment Matrix |
| `candidate_enabled` | Dùng recipe và chạy Candidate trong một chế độ được cấp quyền |

Automatic cutover của Live vẫn yêu cầu `ct.auto_cutover`, Gate PASS, baseline và xác minh sau chuyển đổi. Khi đổi Access Mode, các phiên và run tiếp tục theo quyền hiện tại. Khi thu hồi quyền, worker dừng cấp công việc mới và dọn phần thực thi liên quan. Run đang xác minh cutover tiếp tục xác minh hoặc rollback.

Admin có thể tắt Replay mà vẫn cho phép Live CT và Candidate. Migration giữ Live CT bật cho Plan cũ và lấy quyền Candidate ban đầu từ giá trị Replay cũ. Nhãn riêng, scoring nội bộ và Candidate staging duy trì kiểm soát quyền riêng.
