# Kiểm kê hợp đồng Display Name — 14 tài nguyên MLOps PaaS (Đợt 0)

Tài liệu này khóa hợp đồng kỹ thuật cho đủ 14 loại tài nguyên trong [lộ trình Display Name](./display-name-roadmap.md) trước khi triển khai migration và UI theo từng đợt.

- **Độ dài tối đa:** `128` ký tự sau khi trim khoảng trắng hai đầu (`DISPLAY_NAME_MAX_LENGTH = 128`).
- **Trường lưu trữ:** `display_name = models.CharField(max_length=128, blank=True, default="")` trên từng model; chuỗi rỗng (`""`) biểu thị đang dùng tên mặc định `<prefix>-<public_id.hex[:8]>`.
- **Chiến lược đổi tên (`PATCH`):**
  - Dùng **`PATCH .../{id}/`** cho các tài nguyên đã hỗ trợ cập nhật metadata trực tiếp trên detail (`TrainingWorkspace`, `DriftMonitor`).
  - Dùng **`PATCH .../{id}/metadata/`** cho 12 tài nguyên còn lại có vòng đời thực thi, lệnh điều khiển hoặc tài liệu bất biến (tách hoàn toàn metadata khỏi revision/optimistic lock và worker callback).

---

## 1. Bảng hợp đồng 14 model

| Đợt | Tài nguyên | App / Model | Prefix | Nguồn tên cũ cần rà soát | Trạng thái khóa xóa (trả 409) | Quyền đổi tên |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | Training Workspace | `training` / `TrainingWorkspace` | `workspace` | Không có | `deletion_requested_at__isnull=False` | Owner (`workspace.owner`) |
| 2 | Training Job | `training` / `TrainingJob` | `training` | Không có | `deletion_requested_at__isnull=False` | Owner (`job.owner`) |
| 3 | Build Image | `deployment` / `Build` | `build` | Không có | `project.deletion_state != "active"` hoặc `deletion_requested_at` nếu có | Owner (`build.project.owner`) |
| 3 | Deployment | `deployment` / `Deployment` | `deploy` | Không có | `project.deletion_state != "active"` hoặc `version.deletion_requested_at` | Owner (`deployment.version.project.owner`) |
| 4 | Drift Monitor | `drift` / `DriftMonitor` | `monitor` | `DriftMonitor.name` (giữ nguyên cho loại Monitor; `display_name` tách riêng) | `project.deletion_state != "active"` hoặc `is_active=False` | Owner (`monitor.version.project.owner`) |
| 4 | Drift Run | `drift` / `DriftRun` | `drift` | Không có | `project.deletion_state != "active"` | Owner (`run.monitor.version.project.owner`) |
| 5 | CT Training Recipe | `ct` / `TrainingRecipe` | `recipe` | `document["title"]` (backfill nếu hợp lệ <= 128 ký tự; giữ nguyên `document` gốc) | `project.deletion_state != "active"` | Owner (`recipe.project.owner`) |
| 5 | CT Policy Revision | `ctconfig` / `ConfigRevision` | `config` | `document["title"]` (backfill nếu hợp lệ <= 128 ký tự; giữ nguyên `document` gốc) | `project.deletion_state != "active"` | Owner (`revision.project.owner`) |
| 6 | CT Dataset | `catalog` / `Dataset` | `dataset` | `document.get("title")` (kiểm kê trước migration; giữ `file_name` riêng) | `state == "deleting"` hoặc `project.deletion_state != "active"` | Owner (`dataset.project.owner`) |
| 6 | Baseline | `ctconfig` / `BaselineRun` | `baseline` | Không có | `project.deletion_state != "active"` | Owner (`baseline.revision.project.owner`) |
| 6 | CT Maintenance | `ct` / `MaintenanceRun` | `maintenance` | Không có | `project.deletion_state != "active"` | Owner (`run.project.owner`) |
| 7 | Replay Scenario | `experiments` / `ReplayScenario` | `scenario` | `manifest.get("title")` / `manifest.get("name")` (kiểm kê trước migration) | `project.deletion_state != "active"` | Owner (`scenario.project.owner`) |
| 7 | Replay Session | `experiments` / `ReplaySession` | `replay` | Không có | `project.deletion_state != "active"` | Owner (`session.project.owner`) |
| 7 | Replay Matrix | `experiments` / `ReplayMatrix` | `matrix` | `ReplayMatrix.title` (`max_length=160` — kiểm kê bản ghi > 128 ký tự trước migration) | `project.deletion_state != "active"` | Owner (`matrix.project.owner`) |

---

## 2. Hợp đồng Endpoint REST

| Tài nguyên | Create / List | Detail | Rename (`PATCH`) |
| --- | --- | --- | --- |
| Training Workspace | `POST/GET /api/training-workspaces/` | `GET /api/training-workspaces/{id}/` | `PATCH /api/training-workspaces/{id}/` |
| Training Job | `POST /api/training-workspaces/{ws}/run/`, `GET /api/training-jobs/` | `GET /api/training-jobs/{id}/` | `PATCH /api/training-jobs/{id}/metadata/` |
| Build Image | `POST /api/projects/{p}/builds/`, `GET /api/builds/` | `GET /api/builds/{id}/` | `PATCH /api/builds/{id}/metadata/` |
| Deployment | `POST/GET /api/deployments/` | `GET /api/deployments/{id}/` | `PATCH /api/deployments/{id}/metadata/` |
| Drift Monitor | `POST/GET /api/drift-monitors/` | `GET /api/drift-monitors/{id}/` | `PATCH /api/drift-monitors/{id}/` |
| Drift Run | `POST/GET /api/drift-monitors/{m}/runs/` | `GET /api/drift-runs/{id}/` | `PATCH /api/drift-runs/{id}/metadata/` |
| CT Training Recipe | `POST/GET /api/projects/{p}/ct/configurations/recipes/` | `DELETE .../recipes/{id}/` | `PATCH /api/projects/{p}/ct/configurations/recipes/{id}/metadata/` |
| CT Policy Revision | `POST /api/projects/{p}/ct/configurations/drafts/`, `GET .../configurations/` | `GET .../configurations/{id}/` | `PATCH /api/projects/{p}/ct/configurations/{id}/metadata/` |
| CT Dataset | `POST/GET /api/projects/{p}/datasets/` | `GET/DELETE /api/projects/{p}/datasets/{id}/` | `PATCH /api/projects/{p}/datasets/{id}/metadata/` |
| Baseline | `POST/GET /api/projects/{p}/ct/configurations/{rev}/baseline/` | `GET .../baseline/` | `PATCH /api/projects/{p}/ct/configurations/{rev}/baseline/{id}/metadata/` |
| CT Maintenance | `GET /api/projects/{p}/ct/maintenance-runs/` | `GET /api/projects/{p}/ct/maintenance-runs/{id}/` | `PATCH /api/projects/{p}/ct/maintenance-runs/{id}/metadata/` |
| Replay Scenario | `POST/GET /api/projects/{p}/replay/scenarios/` | — | `PATCH /api/projects/{p}/replay/scenarios/{id}/metadata/` |
| Replay Session | `POST/GET /api/experiments/replays/` | `GET /api/experiments/replays/{id}/` | `PATCH /api/experiments/replays/{id}/metadata/` |
| Replay Matrix | `POST/GET /api/projects/{p}/replay/matrices/` | `GET /api/experiments/matrices/{id}/` | `PATCH /api/experiments/matrices/{id}/metadata/` |

---

## 3. Phạm vi Web UI, Query Keys & Caller ngoài Web

| Đợt | Màn hình / Component Web chịu ảnh hưởng | Query Keys chính cần đồng bộ | Caller ngoài Web cần giữ nguyên `display_name` |
| --- | --- | --- | --- |
| 2 | `TrainingModelPage`, `TrainingWorkspacePage`, `TrainingJobHistory`, `TrainingJobAssignProjectPage`, `BuildDeploymentPage`, CT `Automation` (`Snapshots`) | `trainingQueryKeys.*`, `deploymentQueryKeys.jobs()` | Training runner webhooks, Celery execution watch, CT dry-run/retrain job creator |
| 3 | `BuildDeploymentPage`, `DeploymentPage`, `RunDeploymentPage`, `VersionPage`, `ProjectOverviewPage` | `deploymentQueryKeys.*`, `versionQueryKeys.*`, `projectQueryKeys.*` | Build/Deployment webhooks, K8s/Docker reconcilers, CT candidate builder/deployer |
| 4 | `DriftMonitoringPage`, `CreateDriftMonitoringPage`, `DriftMonitoringDetailPage`, `DriftReportPage` | `monitoringQueryKeys.*` | Drift scheduler Celery beat, Drift webhooks, CT automatic drift runs |
| 5 | `Automation`, `RecipeFields`, `Revisions`, `LiveCtBanner`, `ScenarioFormView`, `MatrixWorkspace` | `ctQueryKeys.recipes(p)`, `ctQueryKeys.revisions(p)`, `ctQueryKeys.liveStatus(p)` | CT `recipes.freeze` (`UniqueConstraint(project, checksum)` phải giữ tên cũ), `revisions.publish` |
| 6 | `Datasets`, `Automation`, `Revisions`, `Baseline`, `MaintenanceRuns`, `Candidate` | `ctQueryKeys.datasets(p)`, `ctQueryKeys.baseline(p, rev)`, `ctQueryKeys.runs(p)` | Dataset validation worker, Baseline scoring worker, CT pipeline runner |
| 7 | `ScenarioFormView`, `ReplayWorkspace`, `ReplayReport`, `MatrixWorkspace`, `ExperimentsPage`, `CompareRuns` | `ctQueryKeys.scenarios(p)`, `ctQueryKeys.replays(p)`, `ctQueryKeys.matrices(p)` | `replay-evaluator` service, Celery matrix worker (`ReplayScenario` `UniqueConstraint(project, checksum)` phải giữ tên cũ) |

---

## 4. Bất biến bắt buộc kiểm chứng cho mọi đợt

1. **Không làm thay đổi hành vi thực thi:** Đổi tên không ghi đè `updated_at` của trạng thái thực thi (dùng `update_fields=["display_name"]` khi cần bảo toàn timestamp autosave/timeout/optimistic lock), không làm tăng `version`/`revision`, không đổi `checksum`, `snapshot_digest`, `idempotency_key`, S3/MinIO URI, Harbor tag, Argo Workflow name, K8s Deployment/Service name, hay MLflow Run ID.
2. **An toàn đồng thời với worker:** Mọi worker nền cập nhật trạng thái (`status`, `error_message`, `completed_at`, `tracking`, ...) phải dùng `update_fields=[...]` rõ ràng, **không bao giờ** gọi `.save()` toàn bản ghi lên đối tượng cũ có thể ghi đè `display_name`.
3. **Deduplication theo `(project, checksum)`:** Khi `TrainingRecipe` (Đợt 5) hoặc `ReplayScenario` (Đợt 7) trả lại bản ghi đã tồn tại qua `get_or_create`, phải giữ nguyên `display_name` hiện có của bản ghi đó.
4. **PostgreSQL parity:** Các truy vấn tìm kiếm/sắp xếp theo tên hiệu lực (`effective_display_name`) phải được kiểm chứng trực tiếp trên PostgreSQL (nơi `Cast(UUIDField, CharField)` có dấu `-`) cũng như SQLite.
