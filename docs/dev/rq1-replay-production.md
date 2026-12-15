# Replay RQ1 trên K3s

## Chuẩn bị dữ liệu

Dùng Diabetes Pilot S0 seed 1701 và đúng Champion Production. Từ gốc repo, chạy lệnh sau trong môi trường Python của Replay.

```powershell
python -m replay.production_bundle package data/rq1-demo/phase2 data/rq1-2a-final data/rq1-demo/phase1/diabetes-logreg d2438433-a368-49cc-bcde-a1672378eb33 a1ab15b0-71c5-477d-a4c3-deeaa205e4b2
```

Lệnh xác minh cặp manifest public và restricted, tạo catalog với ba kỳ `pilot-s0-1701-step`, `pilot-s0-1701-auto`, `pilot-s0-1701-demo` và in hai SHA-256. Tải mỗi archive lên bucket artifacts dưới key `research/rq1/phase2/<kind>/<sha256>.tar.gz`. Dùng đúng digest của tệp thực tế khi tạo ConfigMap `rq1-bundle-source` trong `mlops-paas-core`. ConfigMap có các khóa `RQ1_BUCKET`, `RQ1_PUBLIC_SHA256`, `RQ1_PROVISION_SHA256` và `AWS_DEFAULT_REGION`.

Tạo hai Secret đọc S3 trong cùng namespace, chỉ mount vào init container. `rq1-public-reader` có quyền `s3:GetObject` trên archive public đã duyệt. `rq1-control-plane-reader` có quyền trên đúng hai archive. Hai Secret chứa credential AWS tiêu chuẩn. Dùng khóa riêng cho từng phạm vi và xoay vòng trước khi hết hạn. API và worker không dùng credential của Evaluator. Xác minh IAM bằng cách đọc đúng key những archive đã cấp và kiểm tra thao tác đọc key ngoài phạm vi bị từ chối.

Tạo Secret `rq1-diabetes-s0-labels` chỉ từ `manifest.json` và `labels.csv` trong `pilot-private/diabetes-logreg/1701/S0/base`. Kiểm tra tổng kích thước dưới 1 MiB, đặt `immutable: true` và ghi SHA-256 của hai file dưới dạng annotation. Khi đổi bundle, thay tên Secret theo digest và cập nhật tham chiếu Deployment qua GitOps. Giữ nội dung hai file ngoài Git và terminal output.

ExternalSecret `rq1-replay-hmac` đọc duy nhất `RQ1_REPLAY_EVALUATOR_KEY` từ `mlops/production-secrets`. Nếu chưa có khóa, dùng nhóm 12 trong script quản lý secret rồi xác minh ExternalSecret Ready. Giá trị khóa được truyền vào API, worker và Evaluator từ cùng một Secret.

## Kích hoạt

Sau khi preflight hoàn tất và hai thành viên xác nhận manifest, thêm `components: [replay]` vào overlay Production Control Plane. Render overlay, đối chiếu digest image RQ1 do CD promote, merge và sync Argo. Kiểm tra Pod Ready và đọc được catalog trên mọi replica. API mount public và provision. Worker mount public. Evaluator mount public và nhãn riêng. Khi thay catalog, kết thúc phiên đang chạy, cập nhật digest trong ConfigMap và rollout lại ba workload để tất cả init container tải phiên bản mới.

Xác nhận health, readiness và phản hồi HTTP 403 khi gửi chữ ký không hợp lệ từ workload được phép. Khởi động lại Evaluator trong một phiên smoke khi feedback còn hiệu lực và kiểm tra CT gửi lại capability sau HTTP 428. Kiểm tra worker mới do KEDA tạo đọc đúng checksum. Nếu cần rollback, kết thúc phiên đang chạy rồi khôi phục revision workload và catalog đã xác minh, giữ các bản ghi ngân sách và Evidence trong PostgreSQL.

## Bổ sung Pilot BAF S3/age

Overlay dùng `configMapGenerator` để gắn hai SHA-256 vào tên phiên bản của `rq1-bundle-source`. Ba init container dùng `--baf-s3`. Giai đoạn phát triển dùng IAM role của worker node, nên overlay không còn tham chiếu Secret `rq1-public-reader` và `rq1-control-plane-reader` (Secret và IAM user vẫn được giữ, chỉ không dùng). Cách này cho phép mọi Pod trên các worker đọc cả bucket, kể cả nhãn chỉ dành cho Evaluator; IAM theo từng Pod là bước siết quyền sau này. Trước khi merge, kiểm tra Pod trên worker đọc được archive public và provision mới. Giữ quyền đọc cặp cũ cho đến khi hoàn tất chuyển đổi và xác nhận phương án quay lui.

Người giữ nhãn tạo PVC một lần từ [pvc.yaml](../../k8s/operations/rq1-baf/pvc.yaml) trong namespace `mlops-paas-core`. Kiểm tra StorageClass `ebs-gp3` đã mã hóa. Thay `RQ1_RUNTIME_IMAGE` trong [loader.yaml](../../k8s/operations/rq1-baf/loader.yaml) bằng image Replay đã ký theo digest rồi tạo Pod. Chờ Pod Ready, chạy lệnh dưới đây trong shell có pipeline nhị phân với `PRIVATE` trỏ đến `pilot-private/baf-mlp/1701/S3/age` trên máy giữ nhãn.

```sh
tar -C "$PRIVATE" -cf - manifest.json labels.csv | kubectl -n mlops-paas-core attach -i rq1-baf-s3-loader
kubectl -n mlops-paas-core wait --for=jsonpath='{.status.phase}'=Succeeded pod/rq1-baf-s3-loader --timeout=120s
```

Kiểm tra hai dòng SHA-256 đều báo `OK` rồi xóa Pod loader. Nếu thất bại, xóa Pod và dừng rollout để kiểm tra nguồn. Giữ nguyên PVC. Chỉ Evaluator mount thư mục `age` đã xác minh ở chế độ chỉ đọc. Trước khi chạy CT, đối chiếu checksum catalog trên mọi replica, cả ba kỳ S0, kỳ `pilot-baf-s3-1701-age`, hai endpoint health và chữ ký sai. Gate PASS tự động dẫn tới bước cập nhật sau khi kiểm tra baseline và readiness. Cần có phê duyệt cho việc đổi Champion trước khi chạy.

## Kiểm thử Web

Dùng chủ Project Diabetes và quyền `experiments.control_replay`. Provision tuần tự ba kỳ B4 Replay. Mỗi kỳ dùng seed 1701, cửa sổ 900 giây, deadline sau 6 giờ, profile CPU nhỏ nhất hợp lệ. Xác minh quota 896/220/330 bằng membership của bundle trước khi provision. Chỉ kỳ có policy đang hoạt động đủ điều kiện bắt đầu.

- Kỳ Step chạy một cửa sổ. Đối chiếu Evidence Window, reservation và feedback khi đến hạn. Tải lại trang rồi so cursor.
- Kỳ Auto chạy Auto, Pause, Resume và Stop. Kiểm tra reservation, ledger, khóa idempotency lặp và xung đột expected version.
- Kỳ demo giữ nguyên bảy cửa sổ dành cho lần thao tác trực tiếp. Kiểm tra `issues=[]` sau khi provision.

## Bằng chứng BAF Production

Version `1efdfd7d-e10e-4ad6-a9fb-cb5d19c1bde6`, Deployment `12531f65-2f97-48a4-963a-2dcd9f964aa5`, image digest `sha256:82bc8817beab874e8d826559788139814365a8b7a0a00c0d7a62b1a7848c8f9a`. Năm artifact khớp Pilot lock ở chế độ dry run.

Hai route Champion và Version đều đạt 20/20 mẫu ngày 14/12/2026. Cả hai ghi nhận đúng Version, nhãn, calibration version và ngưỡng `0.88`. Sai số xác suất lớn nhất trên mỗi route là `4.4011849137381986e-08`. Payload thiếu `income` hoặc có `income` sai kiểu trả HTTP 400 trên cả hai route.
