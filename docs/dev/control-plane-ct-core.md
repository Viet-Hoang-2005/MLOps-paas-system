# Control Plane CT Core

CT Core chạy với PostgreSQL, Celery và MinIO trong Docker Compose. Nó tạo Evidence Window, niêm phong prediction và phân pool, tính CBPE/ATC, chạy Evidently và hạch toán nhãn theo episode. Các Project bật tự động hóa có thể đi tiếp qua B4, Training, Build, Gate và Cutover.

## Bật và cấu hình

1. Áp dụng migration Django. Bật `CT_ENABLED=true` trong môi trường Compose để API, worker và Beat cùng nhận cấu hình. Watcher Training, Drift và Deployment Docker bật mặc định. Build lại image Evidently.
2. Chuẩn bị một Project đã Deploy đúng Champion của BAF-MLP hoặc Diabetes-Logreg. `configure_ct` đối chiếu checksum calibration của ModelVersion với Pilot lock.
3. Xuất bundle từ thư mục Pilot và Champion đã được chuẩn bị trong 1.3. Chạy ở môi trường Python tin cậy dùng để chạy Pilot vì công cụ nạp artifact Champion đã xác minh.

```bash
python -m replay.ct_baseline <pilot-directory> <champion-directory> <output-directory>
```

Bundle có `manifest.json`, `reference.csv`, `calibration.csv` và `label_mapping.json`. Reference chỉ gồm feature và dự đoán của Champion. Calibration chứa xác suất và nhãn của partition Calibration. Đưa bundle và `replay/pilot-config.lock.json` vào nơi management command trong container đọc được.

```bash
docker compose exec control-plane python manage.py configure_ct provision \
  --project <project-uuid> --model baf-mlp --mode live \
  --lock <container-path>/pilot-config.lock.json \
  --baseline <container-path>/manifest.json \
  --episode episode-01 --deadline <future-iso8601-with-timezone> \
  --seed 1701 --verify 3072 --train 550 --gate 990
```

Chế độ `live` lấy Champion từ deployment đang phục vụ, mở kỳ thu thập tại lúc kích hoạt và cắt cửa sổ theo mốc UTC. Mặc định `--window-seconds 900` và `--grace-seconds 120`. Khi đổi ModelVersion, kỳ của Champion cũ kết thúc tại thời điểm đổi. Phiên bản mới cần một policy và baseline phù hợp để tiếp tục thu thập. Prediction đến muộn vẫn nằm trong `PredictionRecord` và được thống kê riêng trên chi tiết cửa sổ. Membership và checksum của Evidence đã chốt được giữ nguyên.

Với `--mode replay`, đưa prediction vào `PredictionRecord` qua luồng telemetry hoặc fixture đã xác minh. Dùng `configure_ct register-replay --project <uuid> --manifest <path>` để đăng ký mỗi khoảng UTC `[starts_at, ends_at)`. Manifest dùng `samples` ánh xạ UUID prediction sang khóa mẫu Replay ổn định. Các UUID phải đã tồn tại trong đúng Project, Champion và khoảng thời gian. Kích thước tối đa mỗi cửa sổ lấy từ Pilot lock. Cửa sổ vận hành vượt 20.000 bản ghi hoặc snapshot vượt 64 MiB được đánh dấu không hợp lệ.

## Yêu cầu mở nhãn

Các route của chủ Project dùng JWT và tiền tố `/api/projects/{project_id}/ct/`.

| Method | Path tương đối | Dữ liệu |
| --- | --- | --- |
| GET | `evidence-windows/` hoặc `evidence-windows/{window_id}/` | Trạng thái snapshot, estimator và drift. Chi tiết có số prediction đến muộn. |
| POST | `evidence-windows/{window_id}/label-requests/` | `purpose`, `count`, `round`, `expires_at` |
| GET | `label-requests/{request_id}/` | Trạng thái request và danh sách item được phép mở |
| POST | `label-requests/{request_id}/feedback/` | `item_id` và `label` là khóa lớp `"0"` hoặc `"1"` |
| POST | `label-requests/{request_id}/cancel/` | Giải phóng quota của các item chưa mở |
| POST | `label-requests/{request_id}/evaluator-token/` | Cấp hoặc thay token giữ ở phía Evaluator đến hết deadline của request |

Reserve, feedback và cancel yêu cầu header `Idempotency-Key`. Evaluator gửi cùng payload feedback đến `/internal/ct/label-requests/{request_id}/feedback/` với `Authorization: Bearer <token>`. Sau khi request hết hạn, JWT của chủ Project vẫn có thể truy vấn request hoặc nhận lại kết quả của feedback đã commit bằng cùng key.

Pilot/Replay chỉ chuyển ID và prediction vào Evidence. Evaluator giữ nhãn Replay riêng và chỉ gửi nhãn cho item được reserve. Các truy vấn dùng nhãn trong Control Plane đi qua service theo từng purpose. Hạ tầng Docker cục bộ phục vụ cho 2.B. Tích hợp runner trên K3s thuộc lượt triển khai production.

## Tự động hóa B4 trên Docker Compose

Build Gate Runner tin cậy bằng `docker compose --profile ct build evaluation-gate`.
Bật `CT_ENABLED=true` và dùng các watcher Docker cho Training, Build/Deployment
và Evidently. Từng Project opt-in khi provision bằng hai tham số bổ sung sau.

```bash
--automation-snapshot /datasets/<snapshot-sha256> \
--automation-recipe /recipes/baf-mlp/training
```

Đường dẫn phải đọc được trong container Control Plane. Recipe chứa
`train.py`, `config.json`, `requirements.txt` và `feature_schema.json`. Dùng
snapshot có SHA-256 trong Pilot lock, giữ nguyên năm partition đã khóa.
Control Plane lưu các object riêng theo checksum của nội dung. Training Input
dùng các partition được phép và nhãn `train` đã mở theo ledger. Gate chỉ đọc
Gate và Historical Holdout khi so sánh hai Deployment. Sau khi Gate đạt,
runner tái chấm Reference và Calibration cho Candidate.

- Dò yêu cầu B4 bằng `GET /api/projects/{project_id}/ct/label-requests/?status=pending`.
  Chủ Project có thể cấp token theo request cho Evaluator và gửi feedback qua
  endpoint hiện có. Chi tiết Evidence Window ghi quyết định, số nhãn và lý do.
- Đọc lineage từ `GET /api/projects/{project_id}/ct/maintenance-runs/` và
  `GET /api/projects/{project_id}/ct/maintenance-runs/{run_id}/`. Chi tiết run
  ghi Training, Build, Candidate, Deployment, các bước điều phối và kết quả Gate.
- Gọi `POST /projects/{project_id}/champion/predict` và
  `GET /projects/{project_id}/champion/health` qua ingress Docker. Hai route
  dùng quyền Project của Model Server. Response predict và telemetry chỉ đúng
  Version đã xử lý request. Stage Candidate có endpoint nội bộ để Gate kiểm tra.
- Trong `verifying_cutover`, Deployment trước được giữ để rollback. Theo Pilot
  lock, cần 600 giây quan sát khỏe và có thể rollback sau 120 giây lỗi liên tục.
  Sau `applied`, policy mới dùng baseline Candidate và ngân sách còn lại của
  episode. Một rollout thủ công sang Version chưa có baseline phù hợp sẽ tạm
  dừng tạo cửa sổ CT cho Project đó.

## CT trên K3s Production

Control Plane điều phối B4 qua PostgreSQL và Celery. Evidently đọc các
snapshot đã niêm phong. Training chạy qua Argo và Kubeflow Trainer. Build
và staging dùng WorkflowTemplate hiện có. WorkflowTemplate
`mlops-paas-evaluation-gate-template` chạy cả Gate và bước chuẩn bị baseline.
Runner lấy spec qua API nội bộ bằng token theo attempt. Control Plane đọc
SHA-256 từ output của Workflow rồi kiểm tra kết quả trên S3.

`EXECUTION_BACKEND=argo` áp dụng cho toàn bộ các bước thực thi. Control Plane
tạo các URL gửi sự kiện từ `ARGO_EVENTS_BASE_URL` trong ConfigMap.

1. Khi dựng cụm, promote image Control Plane, Model Server, Evidently và
   Evaluation Gate có hỗ trợ CT. CD thay tag `bootstrap` của Gate bằng tag
   theo commit khi build và promote lần đầu. Sync GitOps và kiểm tra Job
   migration đã áp dụng `ct.0005_gate_workflow_observation`.
2. Bật `CT_ENABLED=true` ở ConfigMap Production cho API, worker và Beat.
   Cấu hình một Project demo bằng lệnh `configure_ct provision` ở trên.
   Có thể thêm `--training-cpu-profile small|medium|large` để chốt tài nguyên
   theo Project. Mặc định BAF dùng large, Diabetes dùng medium. Quota
   Training của chủ Project vẫn áp dụng.
3. Tạo Evidence và gửi phản hồi nhãn hợp lệ. Theo dõi run từ Training đến
   Gate, xác minh Candidate chưa nhận traffic trong lúc staging, rồi kiểm
   tra `model_version_id` qua cùng URL `/projects/{project_id}/champion/predict`
   trước và sau cutover.
4. Tái hiện mất callback, worker restart và lỗi runtime sau cutover trên
   Project demo. Ghi run ID, Workflow UID, thời điểm phát hiện lỗi, thời điểm
   Champion phục hồi và kết quả predict. Dùng các lượt trên cụm để đo MTTR
   và nghiệm thu RQ2.

Các kiểm tra tĩnh chạy bằng `pytest k8s/verify/validate -q`. Bộ này kiểm tra
manifest đã render và mô phỏng trạng thái Workflow trong Kubernetes API.
