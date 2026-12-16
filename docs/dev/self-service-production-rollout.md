# Triển khai self-service lên Production (cờ tắt, nhóm thử hẹp)

Mục tiêu: đưa nhánh `integration/self-service` lên Production mà người dùng bình thường không thấy gì đổi, chỉ nhóm tài khoản thử dùng được luồng CT và Replay tự phục vụ. Mọi cờ mặc định tắt. Quy trình dưới đây chỉ chạy khi chủ dự án cho phép merge vào `main`, vì merge vào `main` tự động build và mở PR promote.

## 1. Cái gì đổi trên Production

| Thành phần | Đổi gì | Ảnh hưởng khi cờ tắt |
| --- | --- | --- |
| Control plane (API, worker, beat) | Image mới, 7 migration, app `scoring` và `ctconfig` | Các route mới kiểm tra cờ và quyền nên từ chối. Beat chỉ thêm `dataset-reconcile` (mỗi 60 giây, không có dữ liệu thì không làm gì) |
| Model-server | Route nội bộ `/internal/scoring/...` | Thiếu token trả 503 `scoring_disabled`. Route không có trong IngressRoute công khai |
| Web | Trang CT tự phục vụ, Dataset | Giao diện tự phục vụ dựa vào API `access`, tài khoản không có quyền không dùng được |
| Evaluator | `/tmp` riêng 2 GiB, `TMPDIR=/tmp` | Xem mục 5 |
| Manifest | ConfigMap cờ, hai ExternalSecret mới | Xem mục 2 và 3 |

## 2. Secret mới

Chỉ có một secret mới: `SCORING_SERVICE_TOKEN`, cùng một giá trị cho model-server và worker Celery. Chỉ worker gọi route chấm điểm (API chỉ tạo phiên, beat chỉ xếp lịch), nên API và beat không nhận token.

Các biến mới khác trong `settings` không phải secret: `CT_SELF_SERVICE_ENABLED`, `CT_CANDIDATE_ENABLED`, `SCORING_ENABLED`, `SELF_SERVICE_AUTO_ENROLL`, `SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN`, `DATASET_QUOTA_BYTES` (mặc định 2 GiB), `SCORING_CONNECT_TIMEOUT_SECONDS`, `SCORING_READ_TIMEOUT_SECONDS`, `SCORING_LEASE_SECONDS`, `SCORING_MAX_ATTEMPTS` và `SCORING_MAX_IN_FLIGHT` (model-server). Các giá trị mặc định của chúng đã đủ cho Production.

Cách chuyển giao theo đúng mẫu `training-secret-key.yaml` (ExternalSecret riêng, `optional: true` ở phía Pod):

| ExternalSecret | Secret đích | Dùng bởi |
| --- | --- | --- |
| `overlays/production/control-plane/scoring-service-token.yaml` | `mlops-scoring-service-token` | `mlops-paas-celery-worker` |
| `overlays/production/model-server/scoring-service-token.yaml` | `mlops-model-server-scoring-token` | `mlops-paas-model-server` |

Dùng hai Secret riêng thay vì thêm vào `mlops-paas-*-secret` vì hai lý do. Thứ nhất, thiếu property trong AWS làm cả ExternalSecret chính báo lỗi đồng bộ, ảnh hưởng DB và JWT. Thứ hai, Secret có `optional: true` nên Pod vẫn khởi động khi chưa có token (scoring tắt, không lỗi).

**Việc cần người có quyền AWS làm trước khi bật `SCORING_ENABLED`** (không tạo từ repo):

- Khóa Secrets Manager hiện có: `mlops/production-secrets` (secret JSON, cùng khóa với `RQ1_REPLAY_EVALUATOR_KEY`).
- Thêm property: `SCORING_SERVICE_TOKEN`, giá trị chuỗi ngẫu nhiên từ 32 byte trở lên (ví dụ `openssl rand -hex 32`). Không in giá trị ra log hay PR.
- Sau khi thêm, ExternalSecret đồng bộ trong tối đa 1 giờ (`refreshInterval`). Muốn nhanh hơn, annotate `force-sync`. Biến môi trường chỉ được nạp lúc Pod khởi động, nên phải khởi động lại worker và model-server (mục 7).

## 3. Cờ và giá trị mặc định

| Cờ | Production (ConfigMap `mlops-paas-control-plane-config`) | Compose cục bộ | Vai trò |
| --- | --- | --- | --- |
| `CT_SELF_SERVICE_ENABLED` | `false` | `false` | Cổng toàn cục của cấu hình CT, Dataset, Replay tự phục vụ |
| `SCORING_ENABLED` | `false` | `false` | Cổng toàn cục của chấm điểm Version đã ghim. Beat chỉ đăng ký `scoring-scan` và `ct-baseline-scan` khi cờ bật (cần khởi động lại beat) |
| `CT_CANDIDATE_ENABLED` | `false` | `false` | Cờ huấn luyện P4 (Candidate, Gate, cutover). Chỉ có tác dụng khi build, training, deployment và Gate cùng một backend: `docker`, hoặc `argo` có `ARGO_CT_GATE_WEBHOOK_URL` (`ct/recipes.py::enabled`). Trên K3s, P4 chạy bằng đường Argo (xem `self-service-p4.md`, mục Argo). Giữ `false` cho đến khi xong bước 1 đến 5 của mục 10 |
| `SELF_SERVICE_AUTO_ENROLL` | `false` | `true` | Tự thêm tài khoản mới vào nhóm `self-service` lúc đăng ký (email và OAuth). Không đụng tài khoản có sẵn |
| `SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN` | rỗng | `.*` | Regex khớp toàn bộ email, không phân biệt hoa thường. **Rỗng nghĩa là không ai được enroll**, kể cả khi `SELF_SERVICE_AUTO_ENROLL=true` |

Quyền thật nằm ở nhóm `self-service` (`catalog.add_dataset`, `ctconfig.use_self_service`, `scoring.run_scoring`). Cờ toàn cục bật mà tài khoản không có quyền thì vẫn không thấy gì. Vì vậy phạm vi nhóm thử được quyết định bởi ai nằm trong nhóm, không phải bởi cờ.

Compose cục bộ giữ `SELF_SERVICE_AUTO_ENROLL=true` và pattern `.*` để dev và `scripts/acceptance` chạy được. Muốn thử hành vi Production cục bộ, đặt `SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN=` (rỗng).

## 4. Nhóm thử (cohort)

`apps/auth/account/enrollment.py` gọi `enroll_self_service(user)` ngay khi tạo tài khoản mới. Điều kiện: cờ bật, pattern không rỗng và `re.fullmatch(pattern, email, IGNORECASE)`. Ví dụ pattern: `mlops-ss-[ab]@example\.com` hoặc `.*@cohort\.example\.com`. Thoát dấu chấm trong tên miền: `.*@example.com` khớp cả `x@exampleXcom`.

Giới hạn cần biết:

- Pattern sai cú pháp không làm hỏng đăng ký: không ai được enroll và log ghi lỗi `SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN is not a valid regex`. Kiểm tra pattern trước khi đưa vào ConfigMap.
- Chỉ áp dụng cho tài khoản mới. Với tài khoản có sẵn, thêm vào nhóm thủ công: `manage.py shell` trong Pod control-plane (`Group.objects.get(name="self-service").user_set.add(user)`).
- Thu hồi: gỡ tài khoản khỏi nhóm. Tạo phiên mới, `claim` và `commit` đều kiểm tra lại quyền nên phiên đang chạy dừng ở lô kế tiếp.

## 5. Evaluator: bộ nhớ tạm

Evaluator chế độ session ghi mỗi đối tượng nhãn kín (tối đa 512 MiB, `replay/session_labels.py`) vào `SpooledTemporaryFile` (vượt 1 MiB thì xuống đĩa), tối đa 4 lượt giao đồng thời (`delivery_slots`). Trường hợp xấu nhất là 4 × 512 MiB = 2 GiB.

Trước đây container có `readOnlyRootFilesystem`, không có `/tmp` ghi được và giới hạn `ephemeral-storage` 320 MiB, nên spool vượt 1 MiB không ghi được xuống `/tmp`, và nếu ghi được thì Pod bị đuổi khi vượt 320 MiB. Thay đổi (`replay/evaluator.yaml`, không đổi mã):

- `emptyDir` `tmp` với `sizeLimit: 2Gi`, mount tại `/tmp`, đặt `TMPDIR=/tmp`.
- `ephemeral-storage` limit của container `evaluator` từ 320Mi lên 2560Mi (2 GiB `/tmp` + 256 MiB `rq1` + dư). `request` giữ 32Mi nên không ảnh hưởng lập lịch.
- Node worker có đĩa 40 GB (`worker_volume_size`), nên mức 2 GiB là trần chứ không phải mức dùng thường. Nhãn thực tế của dataset 8 MiB (Bank Marketing) chỉ vài MiB.

Nếu muốn giới hạn chặt hơn, giảm `delivery_slots` hoặc trần 512 MiB trong `session_labels.py` (trần này đến từ `limits.max_bytes` tối đa của schema Dataset, nên đổi nó là đổi hợp đồng P0).

## 6. Migration

Đã chạy `migrate` trên PostgreSQL 17 rỗng và trên DB nâng cấp từ `main` (có sẵn một user và một Project), sau đó `makemigrations --check` báo không có thay đổi.

| Migration | Nội dung | Ghi chú |
| --- | --- | --- |
| `catalog.0006_datasets` | Bảng Dataset | Thêm bảng |
| `ct.0006_trainingrecipe` | Bảng `TrainingRecipe` | Thêm bảng |
| `ctconfig.0001_initial` | Bảng cấu hình CT (revision, baseline) | Thêm bảng, ràng buộc |
| `scoring.0001_initial` | `ScoringSession`, `ScoredSample` | Thêm bảng, ràng buộc |
| `experiments.0005_...` | `ReplaySession`: `label_pin`, `next_window_at`, `rerun_of_session_id` (null), `run_number` (mặc định 1), `scenario_input` (null); bảng `ReplayScenario` | Cột thêm đều null hoặc có mặc định |
| `production.0002_...` | `PredictionRecord.replay_session_id` (null, có index); đổi options và manager (chỉ state) | **`CREATE INDEX` không `CONCURRENTLY`, chặn ghi vào `production_predictionrecord` trong lúc tạo.** Đếm dòng trước khi promote. Bảng nhỏ thì tạo trong tích tắc; nếu hàng triệu dòng, promote lúc ít lưu lượng |
| `identity.0002_self_service_group` | **Migration dữ liệu duy nhất**: tạo nhóm `self-service` với ba quyền ở trên | Chỉ `get_or_create`, nhóm không có thành viên. Reverse là no-op (nhóm còn lại sau rollback, vô hại) |

Không có `RemoveField`, `DeleteModel`, `AlterField` hay `RunSQL`. Image cũ chạy bình thường trên schema mới, vì cột và bảng mới không được mã cũ dùng. Vì vậy rollback image không cần chạy migration ngược.

Job migration (`mlops-paas-control-plane-migration`, sync-wave 0) chạy trước khi Deployment đổi, bằng image mới.

## 7. Thứ tự merge và promote

0. Điều kiện trước: property `SCORING_SERVICE_TOKEN` đã có trong `mlops/production-secrets` (mục 2); Production không đang chạy workload nặng; đếm dòng `production_predictionrecord` (mục 6); ngân sách AWS còn dư.
1. PR này merge vào `integration/self-service`. Chạy lại acceptance cục bộ trên nhánh tích hợp (`scripts/acceptance`).
2. Chủ dự án cho phép, mở PR `integration/self-service` → `main`. Merge là deploy: workflow `CD Pipeline` build các thành phần đổi (control-plane cùng RQ1 runtime, model-server, web, có thể cả model-packager, evaluation-gate), rồi mở PR `GitOps: Promote images to Production`.
3. Khi PR vào `main` merge, Argo đã áp dụng ngay manifest của nó (ConfigMap cờ tắt, hai ExternalSecret mới, biến `optional` ở Pod, `/tmp` của Evaluator) nhưng image vẫn là tag cũ. Kiểm tra Argo `Synced/Healthy` và Secret mới tồn tại (`kubectl get secret mlops-scoring-service-token mlops-model-server-scoring-token -n mlops-paas-core`, không in giá trị).
4. Mở PR promote, chỉ chấp nhận nếu diff là tag image, digest `mlops-paas-rq1-replay` và không gì khác. Merge. Argo chạy theo sync-wave: ExternalSecret (-1), Job migration (0), Deployment (1).
5. Kiểm tra Job migration `Complete`, các Pod mới `Ready`, rồi chạy mục 8.
6. Bật nhóm thử (mục 9) chỉ sau khi mục 8 đạt.

## 8. Smoke check sau promote (cờ vẫn tắt)

- **Health:** `kubectl get applications -n argocd` đều `Synced/Healthy`; Pod `mlops-paas-control-plane`, `celery-worker`, `celery-beat`, `model-server`, `rq1-evaluator` đều `Ready`; `/health/ready` của control plane và model-server trả 200 (port-forward hoặc curl trong cụm; Ingress công khai không đưa `/health` ra ngoài).
- **Scoring tắt đúng cách:** khi chưa cấu hình token, route nội bộ model-server trả 503 `scoring_disabled`; đã cấu hình mà sai token trả 401 `service_token_invalid`, và route đó không đến được từ `https://mlops-nids-nt114.id.vn` (404).
- **Champion alias predict:** với một Project Production có sẵn và API key, `POST https://mlops-nids-nt114.id.vn/projects/<project-uuid>/champion/predict` trả 200 với đúng Version Champion, nhãn, `calibration_version` và xác suất như trước khi promote. `GET .../champion/health` trả 200.
- **RQ1 benchmark:** đăng nhập tài khoản demo, mở `/dashboard/experiments`, mở một báo cáo benchmark (`/dashboard/experiments/benchmarks/<id>`) và kiểm tra bộ lọc, số ô, timeline giống trước promote.
- **Resilience:** mở `/dashboard/experiments/resilience` và một trang chi tiết `/dashboard/experiments/resilience/<runId>`.
- **Tài khoản thường không thấy self-service:** đăng nhập tài khoản không thuộc nhóm; tab CT tự phục vụ và Dataset không xuất hiện (các API `ct/configurations` và Dataset từ chối).
- **Grafana:** `https://grafana.mlops-nids-nt114.id.vn`, bảng Model Serving (RPS, P95/P99, lỗi 4xx/5xx) không xấu đi, Loki không có lỗi lặp lại từ `celery-worker` hoặc `model-server`.
- **Evaluator:** Pod không bị `Evicted`, `/readyz` trả 200, vẫn nhận `/deliver` có chữ ký.

## 9. Bật nhóm thử

Làm bằng PR GitOps vào `k8s/workloads/overlays/production/control-plane/kustomization.yaml` (khối `patch` ConfigMap), không sửa trực tiếp trên cụm:

```yaml
CT_SELF_SERVICE_ENABLED: "true"
SCORING_ENABLED: "true"
SELF_SERVICE_AUTO_ENROLL: "true"
SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN: 'mlops-ss-[ab]@example\.com'   # thay bằng email tài khoản thử
```

Giữ `CT_CANDIDATE_ENABLED: "false"`. Chỉ bật ở bước 6 và 7 của mục 10, bằng một PR GitOps riêng.

Vì ConfigMap nạp qua `envFrom`, Pod không tự khởi động lại. Sau khi Argo đồng bộ, khởi động lại theo thứ tự: `mlops-paas-model-server` (đọc token), `mlops-paas-celery-worker`, `mlops-paas-celery-beat` (đăng ký `scoring-scan` và `ct-baseline-scan`), `mlops-paas-control-plane`. Rồi:

1. Đăng ký hai tài khoản thử bằng email khớp pattern, qua trình duyệt. Xác nhận mỗi tài khoản có đúng ba quyền và tài khoản không khớp pattern thì không có.
2. Tạo dữ liệu từ hai tài khoản độc lập (mục 10).

Thu hồi: đặt lại pattern về rỗng (hoặc cờ `false`) và khởi động lại control-plane; gỡ hai tài khoản khỏi nhóm nếu cần dừng ngay.

## 10. Acceptance hai tài khoản trên K3s

P4 dùng chung pipeline Argo với đường nghiên cứu. TrainJob chạy trên Karpenter, Kaniko build image và `ct/argo_gate.py` gửi Workflow Gate. Bước 6 và 7 cần `CT_CANDIDATE_ENABLED=true` cho nhóm thử nghiệm. Các bước khác có thể chạy khi cờ này tắt.

Các bước, với hai tài khoản A và B, chỉ dùng trình duyệt:

1. A và B đăng nhập, mỗi bên tạo Project riêng, upload mô hình HGB Bank Marketing (`models/bank-marketing-hgb`), build, deploy. Ghi Version và Deployment UUID.
2. Mỗi bên upload Dataset riêng (có thể cùng nội dung, khác tên) và chờ trạng thái `ready`.
3. Mỗi bên cấu hình CT, publish revision, chạy Replay (chế độ record-only) tới khi thấy HOLD hoặc RETRAIN.
4. Kiểm tra cô lập: A không thấy Project, Dataset, phiên của B (API trả 404); ngân sách của A không trừ ngân sách B; chạy đồng thời không làm phiên nào đói.
5. Kiểm tra Replay không chạm luồng live: số sự kiện live và metric của Project không tăng vì phiên Replay (Grafana, Redpanda topic).
6. Huấn luyện Candidate và chạy Gate theo mục 10b.
7. Duyệt Candidate của A, kiểm tra rollback của B.
8. Xem và xuất báo cáo của từng phiên.
9. Xóa cả hai Project. Kiểm tra S3 dưới `users/<tenant>/models/<project>/`, registry, output huấn luyện, `ScoringSession`, `Dataset`, Version, Pod, Deployment và Service theo UUID. Ghi riêng các Workflow đã kết thúc còn giữ theo TTL và kiểm tra lại khi hết hạn.

Mỗi lượt chạy tuần tự, một workload nặng một lúc, theo trần AWS đã đặt. Theo dõi Grafana và Loki trong suốt lượt chạy.

### 10b. Bước 6–8 trên K3s

Chỉ làm sau khi bước 1 đến 5 đạt và Kyverno IMDS gate (PR 171) đã chạy thật. Mỗi lượt có một job nặng; không chạy hai tài khoản song song ở phần huấn luyện.

1. PR GitOps đặt `CT_CANDIDATE_ENABLED: "true"` trong ConfigMap Production, merge, khởi động lại control-plane, celery-worker, celery-beat. Xác nhận `ARGO_CT_GATE_WEBHOOK_URL` đã có. Với tài khoản thuộc nhóm, `GET /api/projects/<id>/ct/configurations/recipes/` trả `candidate_enabled: true`; tài khoản ngoài nhóm không thấy gì.
2. A chọn recipe Bank Marketing HGB có sẵn, gắn vào cấu hình, đặt `cutover.mode=manual_approval`, publish, rồi chạy Replay `candidate_only` tới RETRAIN.
3. **Bước 6.** Ghi UUID của TrainJob, Build, Candidate Version và Deployment. Kiểm tra TrainJob trên pool huấn luyện, Kaniko và callback thành công, rồi Pod `deploy-<deployment-uuid>` ở trạng thái Ready trên pool `user-runtime`. Gate chấm hai Service riêng trong `mlops-paas-serving`. Trước khi duyệt, `/projects/<project-uuid>/champion/health` vẫn trả Version cũ. Ghi kết quả Gate và số đo trên historical holdout. Nếu Gate không đạt hoặc chủ Project từ chối, kiểm tra Champion giữ nguyên và Deployment cùng Service staging được dọn.
4. **Bước 7.** Khi Gate đạt, A duyệt. Kiểm tra cả hai runtime khỏe, trạng thái chuyển từ `verifying_cutover` sang `applied`, Champion trỏ đúng Version mới và runtime cũ được dọn. Chạy riêng B khi slot đã nhả. Trong lúc B ở `verifying_cutover`, chỉ dùng kịch bản rollback đã duyệt trên Candidate thử nghiệm của B. Xác nhận `rolled_back`, Champion cũ của B khỏe, Candidate của B được dọn và Champion của A không đổi.
5. **Bước 8.** Mở báo cáo từng phiên đã kết thúc, tải JSON và CSV. Đối chiếu UUID phiên, Gate và kết quả triển khai với bước 6–7. Tài khoản còn lại phải nhận 404 khi đọc hoặc tải báo cáo bằng UUID. Lưu bằng chứng trước khi xóa Project ở bước 9.

Khi kiểm tra quota, B bắt đầu `candidate_only` trong lúc A huấn luyện sẽ bị từ chối với `heavy_job_quota_exceeded`, job huấn luyện thường của tài khoản khác nhận `training_concurrency_exceeded`. Thử Stop khi đang huấn luyện trong lượt riêng và kiểm tra quota tuần, Pod TrainJob, Workflow và slot sau khi dọn.

Nếu cần dừng trước cutover, dùng Stop, đặt lại `CT_CANDIDATE_ENABLED: "false"` qua GitOps và khởi động lại API, worker và beat. Kiểm tra cleanup. Khi đã chuyển traffic, theo dõi cho tới khi xác minh hoặc rollback hoàn tất.

## 11. Rollback

Thứ tự từ nhẹ đến nặng:

1. **Tắt cờ.** PR GitOps đặt lại `CT_SELF_SERVICE_ENABLED`, `SCORING_ENABLED`, `CT_CANDIDATE_ENABLED`, `SELF_SERVICE_AUTO_ENROLL` về `"false"` và pattern về rỗng, rồi khởi động lại model-server, worker, beat và control-plane. Dữ liệu tài khoản thử giữ nguyên, người dùng thường không bị ảnh hưởng.
2. **Gỡ nhóm:** xóa thành viên khỏi nhóm `self-service` nếu cần chặn tức thì mà chưa kịp đợi Argo.
3. **Ghim lại image:** `git revert` commit của PR promote (hoặc đặt lại tag và digest cũ trong `overlays/production/{control-plane,model-server,web}/kustomization.yaml` và `replay/kustomization.yaml`), merge, Argo đồng bộ. Không cần migration ngược vì schema chỉ thêm (mục 6). Bảng mới và nhóm `self-service` ở lại, mã cũ bỏ qua chúng.
4. **Chỉ Evaluator:** hoàn tác `evaluator.yaml` bằng revert; phiên session đang chạy cần dừng trước.

Không xóa ExternalSecret hay property AWS khi rollback; Pod có `optional: true` nên không phụ thuộc vào chúng.

## 12. Rủi ro còn lại

- Chưa dựng K3s hay Argo thật trong lane này: manifest chỉ kiểm bằng `kustomize build` (qua `kubectl kustomize`) và `k8s/verify/validate` (65 test đạt).
- `production.0002` tạo index không `CONCURRENTLY` (mục 6).
- ConfigMap không có hash trong tên, nên đổi cờ phải kèm khởi động lại thủ công (mục 9).
- Xác minh staging, Gate, cutover, rollback và xuất báo cáo trên K3s theo mục 10b sau khi promote image Control Plane.
