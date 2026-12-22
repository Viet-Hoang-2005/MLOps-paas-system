# Lộ trình & Tiến độ CT / Replay Tự phục vụ (P0–P5 & Đợt R1–R5)

Tài liệu này hợp nhất lộ trình tổng quát hóa hệ thống CT & Replay thành nền tảng MLOps PaaS đa người dùng (gộp từ `ct-replay-self-service-roadmap.md` cũ và `ct-replay-self-service-stage-a.md`) và cập nhật **trạng thái hoàn thành thực tế** tính đến sau Đợt R5 và Refactor UI.

---

## 1. Tiêu chí nghiệm thu PaaS đa người dùng

Một tài khoản mới, **chỉ sử dụng trình duyệt** (không cần AWS Console, Git, SSH, `kubectl`, Django Admin hay thêm Project vào catalog), phải tự thực hiện được trọn vẹn 9 bước:

1. Tạo Model Project, upload/train model và deploy Champion.
2. Upload dataset riêng và tạo snapshot đã kiểm định.
3. Cấu hình Continuous Training (chọn mẫu B4, tính Baseline).
4. Tạo kịch bản và chạy Replay (hoặc bật Live CT).
5. Quan sát quyết định `HOLD` hoặc `RETRAIN` kèm giải thích & sổ nhãn.
6. Huấn luyện Candidate (`TrainingRecipe`) và chạy Evaluation Gate.
7. Phê duyệt / triển khai Version mới (và quay lui khi cần).
8. Xem, so sánh và xuất báo cáo (JSON / CSV).
9. Xóa toàn bộ tài nguyên đã tạo (không để lại tài nguyên mồ côi trên DB, S3, Harbor, K8s).

Đồng thời, **hai tài khoản khác nhau** phải chạy được quy trình này đồng thời với dữ liệu, quyền truy cập và ngân sách hoàn toàn độc lập.

---

## 2. Bảng tổng hợp tiến độ triển khai

### Giai đoạn 1 — Xây dựng lõi Self-Service (P0 – P5 & Stage A)

| Giai đoạn | Phạm vi chính | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| **P0 — Hợp đồng & Phạm vi** | 7 JSON Schema v1, validator chung, bảng điều kiện chặn tính năng, quy tắc 2 đồng hồ, chọn model thứ 3 (`bank-marketing-hgb`), bộ contract tests | **Hoàn tất** | `common/contracts/`, `models/bank-marketing-hgb/` |
| **P1 — Dataset theo Project** | Presigned upload, xác minh checksum & đóng băng snapshot, wizard ánh xạ cột, tách split, xuất private labels S3, xóa dọn an toàn | **Hoàn tất** | `apps/catalog/` |
| **P2 — Cấu hình & Baseline trên Web** | Revision bất biến (`draft/validate/publish/diff/export/import`), mẫu B4, Baseline job qua Version ghim, thay thế đọc catalog tĩnh | **Hoàn tất** | `apps/ctconfig/` |
| **P3 — Replay & Chấm điểm thật (MVP)** | Route nội bộ `predict-batch` (`apps/scoring`), `ReplayScenario`, Evaluator `session-v1` đọc nhãn động từ S3 qua HMAC, Replay Console (`Step/Auto/Pause/Resume/Stop/Run again`) | **Hoàn tất** | `apps/scoring/`, `apps/experiments/`, `replay/ct_evaluator.py` |
| **Stage A — Sửa lỗi nghiệp vụ CT & Replay** | Sửa đồng bộ trạng thái phiên, lease/reconciler, khóa `project_lock`, dọn dẹp tài nguyên khi hủy/xóa | **Hoàn tất** | Đã tích hợp vào `main` |
| **P4 — Candidate, Gate & Cutover (nền tảng)** | Đóng băng `TrainingRecipe`, chạy Candidate trên Docker và Argo (K3s), Staging riêng, Evaluation Gate, Approve/Reject & Cutover | **Hoàn tất** | `apps/ct/recipes.py`, `apps/ct/argo_gate.py` |

### Giai đoạn 2 — Hoàn thiện chuẩn PaaS Sản phẩm (Đợt R1 – R5 & Refactor UI)

| Đợt | Phạm vi chính | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| **Đợt R1 — Dry-run, Rollback & GPU Recipe** | Hoàn thiện P4.2 & P4.4: Validate + Dry-run Training Job cho `TrainingRecipe`; Manual Rollback ở cả `verifying_cutover` và `applied`; mở khóa `cpu_profile` (`small/medium/large`) và tùy chọn GPU (`t4`/`a10g`) | **Hoàn tất** | Tương thích ngược `schema_version: 1`, tận dụng quota GPU AWS mới cấp |
| **Đợt R2 — Live CT & Live Labeling Inbox** | Hoàn thiện P4.4 Live & P5.3: kích hoạt CT Live (`manual_approval` mặc định, `automatic` yêu cầu quyền `ct.auto_cutover`), tự tắt Live CT khi đổi Champion thủ công, Inbox gán nhãn trực tiếp & Upload CSV Feedback (kèm CSV mẫu) | **Hoàn tất** | Hỗ trợ chuẩn hóa cả khóa `"0"/"1"` lẫn tên lớp |
| **Đợt R3 — Ma trận thực nghiệm (Matrix)** | Hoàn thiện P5.2: `ReplayMatrix` điều phối tuần tự (`policy × scenario × seed`), cột `max_matrix_cells` trên `ReplayPlan` (mặc định 18), chế độ `Single Replay \| Experiment Matrix \| Compare Runs` và RQ1 Template (`rq1-v1`) | **Hoàn tất** | Giữ nguyên ràng buộc `one_active_replay_per_project` |
| **Đợt R4 — Quản trị Web & Operator RQ2** | Hoàn thiện P5.4: trang `/dashboard/admin` cho `is_staff` (Plans & Quotas, Users & Permissions, `PlatformRetentionPolicy` + Dry-run/Cleanup, Audit Log) và bảng Operator RQ2 trên `/dashboard/experiments/resilience` (`experiments.run_resilience`) | **Hoàn tất** | Cổng an toàn `RQ2_OPERATOR_WEB_ENABLED=false` trên Production |
| **Đợt R5 — Production Thuần Self-Service & Cô lập** | Hoàn thiện P5.5: gỡ `CT_CONFIGURATION_CATALOG`, `RQ1_REPLAY_CATALOG` và static RQ1 bundle mounts khỏi K3s Production; chạy Evaluator thuần `--self-service`; bật `SELF_SERVICE_AUTO_ENROLL=true` và `TRAINING_GPU_ENABLED=true`; tích hợp sẵn CT/Replay self-service vào `docker-compose.yml`; siết IMDSv2 & IAM trong Terraform | **Hoàn tất** | Không còn phụ thuộc bundle tĩnh khi tạo Project/Dataset mới |
| **Refactor UI — CT, Experiments & Training** | Rút gọn `ContinuousTrainingPage` từ 10 tab xuống 4 trụ cột (`Overview \| Operations \| Configuration \| Replay Lab`), tạo shared `StepLine`, `PageTabs` thống nhất cho `ExperimentsPage`, chuẩn hóa `controlSize` cho `Input`/`Select`, gom nhóm Additional Artifacts và sửa toàn bộ i18n | **Hoàn tất** | Giữ tương thích 100% URL `?tab=...` cũ |

---

## 3. Việc còn lại ở mức vận hành / nghiệm thu

- **Nghiệm thu E2E Production:** Chạy kiểm thử toàn trình trên cụm K3s (`https://mlops-nids-nt114.id.vn`) bằng tài khoản mới với 2 case study (`Diabetes-Logreg`, `BAF-MLP`) và mô hình thứ 3 (`Bank Marketing HGB`) theo hướng dẫn tại [self-service-verification-models.md](self-service-verification-models.md).
- **Cải tiến tương lai (không chặn phát hành):**
  - Hỗ trợ `predict_proba_logit` ở `model-packager` và `machine-learning-serving` cho các estimator sklearn không có `decision_function` (như Random Forest).
  - Hạ `worker_imds_hop_limit` từ `2` xuống `1` trên static worker nodes sau khi chuyển 6 dịch vụ lõi sang Pod-level credentials.
