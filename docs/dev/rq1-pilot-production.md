# Nạp Pilot và xác minh Champion trên K3s

Chạy từ revision đã được CD promote. Đối chiếu digest của Control Plane, Model Packager, Web và image `mlops-paas-rq1-replay` do CD ký. Xác nhận migration Experiments đã chạy và policy PostgreSQL đã đồng bộ.

## Nạp báo cáo Pilot

Từ repo có dữ liệu đã duyệt, đóng gói tập seed 1701.

```powershell
python -m replay.pilot_import_bundle export data/rq1-2a-final/pilot-summary data/pilot-transfer.tar.gz `
  --run-index data/rq1-2a-final/results-diabetes/run-index.json `
  --run-index data/rq1-2a-final/results-baf-b4/run-index.json
```

Lưu hai SHA-256 do CLI in ra. Đối chiếu SHA-256 của summary với manifest Đợt 0. Upload archive lên prefix riêng trong bucket artifacts và tạo presigned GET ngắn hạn. Tạo Secret `rq1-pilot-transfer` trong `mlops-paas-core` với `PILOT_BUNDLE_URL` và `PILOT_BUNDLE_SHA256`. Chuyển giá trị qua file tạm có quyền đọc giới hạn và xóa file sau khi tạo Secret.

Tạo ConfigMap `rq1-pilot-import` với `PILOT_OWNER` là UUID chủ Project Diabetes và `PILOT_SUMMARY_SHA256` là checksum của `summary.json`. Trong Pod Control Plane chạy `python manage.py grant_demo_research_access --owner <uuid>` để cấp quyền.

Áp dụng policy trong `k8s/operations/rq1-import/network-policy.yaml`. Thay cả hai giá trị `RQ1_RUNTIME_IMAGE` trong `job.yaml` bằng reference Harbor theo digest đã ký và dùng `kubectl create -f` để nhận tên Job. Đọc log container `import` để ghi UUID báo cáo, rồi chạy lại Job với cùng checksum để kiểm tra idempotency. Xóa Secret và ConfigMap tạm sau lượt nhập. Lưu UUID báo cáo cùng checksum và thời điểm UTC.

Mở Experiments bằng chủ demo và đối chiếu 52 ô hoàn tất, 18 ô BLOCKED, 426 dòng paired, seed 1701 và BAF chỉ có B4 cùng các ablation tương ứng. Đọc chi tiết một ô của mỗi model. Kiểm tra quyền bằng một tài khoản thiếu quyền và một tài khoản có quyền nghiên cứu khác chủ.

## Chuẩn bị và kiểm thử Champion

```powershell
python -m replay.demo.champions diabetes-logreg data data/rq1-demo/phase1/diabetes-logreg
python -m replay.demo.champions baf-mlp data data/rq1-demo/phase1/baf-mlp
```

Giữ baseline, năm partition và recipe trong thư mục provision được bảo vệ. Dùng `smoke.csv` lấy payload theo raw input schema và xác suất chuẩn. Với mỗi sample, so Version ID, nhãn, calibration version, threshold và xác suất qua route Champion và route Version. Dùng sai số tối đa `1e-6` cho Diabetes và `1e-5` cho BAF. Lưu kết quả theo sample ID, thời điểm UTC và image digest.

Truyền nội dung Pilot lock qua stdin cho Pod Control Plane bằng `kubectl exec -i`. Chạy `python manage.py verify_champion_checksums --lock - --lock-sha256 <checksum-từ-preflight> --model diabetes-logreg --version-id <uuid>`. Pod dùng quyền đọc S3 sẵn có để đối chiếu từng artifact. Chạy lại với `--apply` sau khi xác minh các byte. Với BAF, upload model, Transformer, calibration, mapping, schema, metrics và params của Champion đã khóa, build với requirements tương ứng, đăng ký rồi kiểm tra checksum trước khi deploy CPU. Tạo `RQ2-Resilience` private với Preview Diabetes theo luồng Web.

Ghi UUID chủ, ba Project, hai Version, hai Deployment, báo cáo, digest và kết quả smoke vào biên bản riêng. Đối chiếu hai xác nhận Đợt 0 và kiểm tra tài nguyên worker, ngân sách AWS trước mỗi workload nặng. Thực hiện các lượt tuần tự. Catalog và Evaluator được cấu hình ở Đợt 2.
