# Tài liệu Kỹ thuật & Vận hành (`docs/dev/`)

Thư mục này lưu các tài liệu kỹ thuật hiện hành cho phân hệ **Continuous Training (CT)**, **Dataset Replay**, **Experiment Matrix**, **Web Admin** và **Thực nghiệm KLTN (RQ1/RQ2)** — đã được gom gọn và cập nhật theo trạng thái hệ thống sau Đợt R1–R5.

## Mục lục tài liệu

| Tệp | Vai trò | Khi nào nên đọc |
| --- | --- | --- |
| [`display-name-roadmap.md`](./display-name-roadmap.md) | **Lộ trình Display Name** | Triển khai đặt tên cho 14 loại tài nguyên, chuẩn hóa Table, Select và nghiệm thu trên Docker, K3s. |
| [`ct-replay-self-service-architecture.md`](./ct-replay-self-service-architecture.md) | **Kiến trúc & Hợp đồng kỹ thuật Self-Service** | Tra cứu JSON Schema v1, validator, quy tắc 2 đồng hồ, scoring nội bộ, Evaluator `session-v1`, Candidate/Gate/Rollback (R1), Live CT & Inbox (R2), Matrix (R3), Web Admin & Operator RQ2 (R4), và cô lập tenant. |
| [`ct-replay-self-service-roadmap.md`](./ct-replay-self-service-roadmap.md) | **Lộ trình & Tiến độ hoàn thành** | Theo dõi tiêu chí nghiệm thu 9 bước PaaS đa người dùng và trạng thái hoàn tất toàn bộ P0–P5, Stage A, R1–R5 và đợt Refactor UI. |
| [`self-service-production-operations.md`](./self-service-production-operations.md) | **Vận hành Production K3s (Sau Đợt R5)** | Kiểm tra feature flags hiện hành trên K3s, External Secrets, cấu hình Evaluator `--self-service`, quy trình promote/smoke check, quản trị `/dashboard/admin` và quy trình rollback. |
| [`rq1-rq2-benchmark-guide.md`](./rq1-rq2-benchmark-guide.md) | **Hướng dẫn Thực nghiệm & Đối chiếu KLTN (RQ1/RQ2)** | Tra cứu giao thức đo RQ1/RQ2 (`demo-protocol-v2.json`), lệnh preflight `replay.demo`, chạy ma trận/Candidate ngoại tuyến, nhập báo cáo Benchmark v2 và tái lập local legacy. |
| [`self-service-verification-models.md`](./self-service-verification-models.md) | **Kiểm chứng End-to-End trên 3 Mô hình** | Hướng dẫn chuẩn bị dữ liệu và nghiệm thu thực tế cho `Diabetes-Logreg`, `BAF-MLP` và mô hình thứ 3 (`Bank Marketing HGB`) trên Docker và K3s Production. |
