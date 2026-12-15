# Cách ly tenant cho CT và Replay tự phục vụ

Ngày 15/12/2026, Việt Hoàng chốt giữ IAM role trên worker tĩnh trong giai đoạn phát triển và dùng Kyverno để chặn Pod chạy mã người dùng trong lúc NetworkPolicy chưa có hiệu lực. IAM theo Pod là bước tiếp theo. Evaluator trong `mlops-paas-core` tiếp tục dùng IMDS theo thiết kế của PR #148.

## Rủi ro trên worker tĩnh

Rà soát Production ghi nhận khoảng trễ 2–4 giây trước khi NetworkPolicy chặn đường tới IMDS. Pod thiếu nhãn khớp selector của NetworkPolicy có thể giữ đường kết nối sau khoảng trễ đó. Node Karpenter yêu cầu IMDSv2 và đặt hop limit là 1. Cuộc rà soát trước triển khai xác nhận các Pod và Deployment Serving đang chạy, WorkflowTemplate Execution và ClusterTrainingRuntime Training đều dùng nhãn khớp NetworkPolicy của chúng.

## Triển khai tạm bằng Kyverno

Argo CD quản lý `ClusterPolicy/inject-imds-gate` qua Application `mlops-prod-cluster-image-verification`. Kyverno đặt initContainer chuẩn ở đầu danh sách của mọi Pod tạo mới trong `mlops-paas-serving`, `mlops-paas-training` và `mlops-paas-execution`. Gate dùng ảnh BusyBox ghim digest và chỉ mở khi ba lần kết nối TCP liên tiếp tới IMDS thất bại. Mỗi lần kiểm tra cách nhau ít nhất hai giây. Gate trả mã lỗi 1 sau 40 giây nếu vẫn chưa đạt điều kiện.

NetworkPolicy tiếp tục bảo vệ Pod sau khi khởi động. Pod đã tồn tại nhận gate khi controller tạo Pod thay thế. Xem [cách kiểm tra và rollback](../../k8s/README.md#imds-gate).
