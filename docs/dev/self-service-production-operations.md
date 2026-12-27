# Vận hành Self-Service trên K3s Production (Sau Đợt R5)

Tài liệu này thay thế `self-service-production-rollout.md` (bản cũ thời kỳ cờ tắt, nhóm thử hẹp) và phản ánh đúng trạng thái vận hành **thuần Self-Service** của cụm K3s Production (`https://mlops-nids-nt114.id.vn`) sau Đợt R5.

---

## 1. Cấu hình Feature Flags hiện tại trên Production

Khai báo tại `k8s/workloads/overlays/production/control-plane/kustomization.yaml` (ConfigMap `mlops-paas-control-plane-config`, `sync-wave: "-1"`):

| Biến môi trường | Giá trị Production | Vai trò |
| --- | --- | --- |
| `CT_SELF_SERVICE_ENABLED` | `"true"` | Bật cấu hình CT, Dataset, Replay tự phục vụ cho mọi tài khoản có quyền. |
| `CT_CANDIDATE_ENABLED` | `"true"` | Bật Candidate Training (`TrainingRecipe`), Evaluation Gate, Cutover & Rollback qua Argo. |
| `SCORING_ENABLED` | `"true"` | Bật chấm điểm nội bộ theo Version ghim cho Baseline & Replay; Beat đăng ký `scoring-scan` & `ct-baseline-scan`. |
| `SELF_SERVICE_AUTO_ENROLL` | `"true"` | Tự động thêm tài khoản mới đăng ký (email & OAuth) vào nhóm `self-service`. |
| `SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN` | `".*"` | Khớp mọi tài khoản mới (muốn giới hạn nhóm thử chỉ cần thu hẹp regex hoặc đặt rỗng). |
| `TRAINING_GPU_ENABLED` | `"true"` | Mở tùy chọn GPU (`t4`/`a10g`) trong `TrainingRecipe` & Training Workspace trên Karpenter `training-gpu`. |
| `RQ2_OPERATOR_WEB_ENABLED` | `"false"` | **Giữ tắt trên Production** để chặn chèn lỗi hạ tầng từ Web trừ khi bật có kiểm soát trên cụm thử nghiệm. |
| `RQ1_REPLAY_EVALUATOR_URL` | `http://mlops-paas-rq1-evaluator.mlops-paas-core.svc.cluster.local:8090/deliver` | Endpoint nội bộ của Replay Evaluator. |

**Các thành phần legacy đã gỡ khỏi K3s Production ở Đợt R5:**
- Đã gỡ `CT_CONFIGURATION_CATALOG` và `RQ1_REPLAY_CATALOG`.
- Đã gỡ toàn bộ `initContainers` tải `rq1-bundles/public-bundle`, PVC `rq1-baf-s3-restricted` và Secret `rq1-diabetes-s0-labels`.
- `mlops-paas-rq1-evaluator` chạy thuần với cờ `--self-service`, đọc nhãn động từ S3 qua presigned GET URL ngắn hạn.

---

## 2. Secrets & Tài nguyên bổ sung

### 2.1. External Secrets (`mlops/production-secrets` trên AWS Secrets Manager)
- `SCORING_SERVICE_TOKEN` (chuỗi ngẫu nhiên ≥ 32 byte) được đồng bộ qua 2 ExternalSecret riêng (`optional: true` để không làm lỗi Pod khi thiếu):
  - `k8s/workloads/overlays/production/control-plane/scoring-service-token.yaml` → `mlops-scoring-service-token` (chỉ gắn vào `mlops-paas-celery-worker`).
  - `k8s/workloads/overlays/production/model-server/scoring-service-token.yaml` → `mlops-model-server-scoring-token` (gắn vào `mlops-paas-model-server`).
- `RQ1_REPLAY_EVALUATOR_KEY`: khóa HMAC-SHA256 dùng chung giữa Control Plane, Celery Worker và Evaluator.

### 2.2. Replay Evaluator (`/tmp` spool)
- Mỗi lượt giao nhãn session tối đa 512 MiB (`SpooledTemporaryFile`), tối đa 4 lượt đồng thời → cấp `emptyDir` `tmp` với `sizeLimit: 2Gi` (`TMPDIR=/tmp`) và `ephemeral-storage` limit `2560Mi` để tránh `Evicted`.

### 2.3. Chạy cục bộ không cần bundle RQ1
- `docker-compose.yml` đã tích hợp sẵn chế độ CT/Replay self-service sạch (không mount `research/rq1-locked/rq1-demo`) cùng container `rq1-evaluator --self-service`.
- Giữ `docker-compose.rq1-replay.yml` riêng để tái lập/đối chiếu KLTN khi cần.

---

## 3. Quy trình Promote, Sync-Wave & Smoke Check

### 3.1. Thứ tự đồng bộ Argo CD
1. Merge vào `main` → GitHub Actions CD build, Trivy scan, Cosign sign và mở PR `GitOps: Promote images to Production`.
2. Merge PR promote → Argo CD chạy theo `sync-wave`:
   - Wave `-1`: ConfigMap & ExternalSecret.
   - Wave `0`: Job `mlops-paas-control-plane-migration` (chạy `migrate` trước khi rollout Deployment).
   - Wave `1`: `mlops-paas-control-plane`, `celery-worker`, `celery-beat`, `celery-health-worker`, `model-server`, `web`.
3. **Lưu ý ConfigMap:** ConfigMap nạp qua `envFrom` nên khi đổi cờ cần khởi động lại Deployment theo thứ tự: `mlops-paas-model-server` → `mlops-paas-celery-worker` → `mlops-paas-celery-beat` → `mlops-paas-control-plane`.

### 3.2. Checklist Smoke Check sau Promote
- **Argo CD & Pod Health:** `kubectl get applications -n argocd` đều `Synced/Healthy`; các Pod core + `rq1-evaluator` đều `Ready`; `/health/ready` nội bộ trả `200`.
- **Route Scoring nội bộ:** gọi từ domain công khai trả `404`; gọi nội bộ sai `X-Service-Token` trả `401 service_token_invalid`.
- **Champion Predict:** `POST https://mlops-nids-nt114.id.vn/projects/<uuid>/champion/predict` trả `200` đúng `version`, `calibration_version`, `decision_threshold`.
- **Self-Service Auto-Enroll:** đăng ký tài khoản mới qua Web, xác nhận nhận đủ nhóm `self-service` (`catalog.add_dataset`, `ctconfig.use_self_service`, `scoring.run_scoring`) và thấy đầy đủ tab Configuration/Datasets/Replay Lab.
- **Observability:** Grafana (`https://grafana.mlops-nids-nt114.id.vn`) không tăng lỗi 4xx/5xx, Loki không có vòng lặp lỗi ở `celery-worker`, `model-server`, `rq1-evaluator`.

---

## 4. Quản trị, Dọn dẹp & Rollback

### 4.1. Quản trị trên Web (`/dashboard/admin`)
Tài khoản `is_staff` có thể thao tác trực tiếp không cần SSH:
- **Plans & Quotas:** điều chỉnh giới hạn `windows`, `predictions`, `vcpu_seconds`, `max_matrix_cells` theo gói hoặc từng tài khoản.
- **Users & Permissions:** gán/thu hồi nhóm `self-service`, quyền `ct.auto_cutover`, `experiments.run_resilience`. Thu hồi nhóm `self-service` sẽ chặn ngay ở lô `claim`/`commit` kế tiếp của phiên đang chạy.
- **Retention & Cleanup:** cấu hình `PlatformRetentionPolicy` (mặc định 90 ngày session/matrix, 24h upload dở, 365 ngày audit log), chạy **Dry-run Preview** rồi **Run Cleanup** (tuyệt đối không xóa phiên đang chạy hoặc snapshot còn tham chiếu).

### 4.2. Quy trình Rollback (từ nhẹ đến nặng)
1. **Tắt cờ nhanh qua GitOps:** đặt `CT_CANDIDATE_ENABLED` hoặc `CT_SELF_SERVICE_ENABLED` / `SCORING_ENABLED` về `"false"`, `SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN` về `""`, rồi restart 4 Deployment lõi.
2. **Thu hồi quyền tức thì:** gỡ user khỏi nhóm `self-service` trên `/dashboard/admin`.
3. **Quay lui Image:** `git revert` commit của PR promote (các migration self-service đều chỉ thêm bảng/cột nullable nên image cũ vẫn chạy tương thích trên schema mới, không cần chạy migration ngược).
