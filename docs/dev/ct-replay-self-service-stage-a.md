# Đợt A — Sửa lỗi nghiệp vụ CT và Replay

## CT Live

- Self-Service Recipe sử dụng snapshot đã ghim để tạo đầu vào Evaluation Gate. Training Job nhận tập train, validation, reference và calibration theo hợp đồng recipe. Gate giữ riêng dữ liệu đánh giá.
- `stop_at_candidate` kết thúc ở Candidate. Live Manual và Automatic tính baseline Candidate trước cutover. Sau khi probe đạt, Control Plane phát hành revision kế tiếp và kích hoạt baseline mới trong cùng transaction. Episode, deadline và ngân sách giữ nguyên qua các lần chuyển Champion.
- Khi rollback trong thời gian xác minh, Champion và baseline trước đó được khôi phục. Nếu không còn runtime cũ khỏe, CT tạm dừng và ghi lý do.
- CT Live và Replay dùng chung quyền theo gói, giới hạn compute của episode và slot Candidate. Khi hết slot, hệ thống ghi Hold để cửa sổ tiếp theo xét lại.

## Xóa Project và báo cáo

- Worker xóa Project dừng Matrix, Replay và scoring sau khi các lease đang hoạt động kết thúc, rồi giải phóng các lượt cấp nhãn còn giữ chỗ. Cleanup DB xóa Matrix trước ReplayScenario. Các lệnh xóa storage tiếp tục dùng cơ chế retry của Project.
- Báo cáo tổng hợp dựa trên `gate.status`. Một Candidate chưa tới Gate được ghi riêng. Phép tính paired delta yêu cầu cùng điều kiện, cùng seed và đủ cửa sổ. Các lượt khác điều kiện vẫn xem được riêng.
- `predict_calls` trong báo cáo v1 tiếp tục biểu thị số mẫu đã chấm điểm. `details.batch_dispatches` đếm số lần worker chuẩn bị gửi batch, gồm retry. Nếu worker dừng ngay trước khi gửi, lần chuẩn bị vẫn được tính. Phiên tạo trước migration trả `null`.

## Kiểm thử và triển khai

- Áp dụng migration `scoring.0002_scoringsession_batch_dispatches` cùng bản Control Plane ở lần nâng cấp. Dữ liệu phiên cũ được giữ lại.
- Các bài hồi quy bao phủ xóa Matrix theo trạng thái, chuỗi hai lần đổi Champion, kết quả Gate thiếu hoặc lỗi và điều kiện ghép cặp trong báo cáo.
- Đợt B nghiệm thu hành trình qua trình duyệt và workload Docker thực. Đợt C nghiệm thu K3s và hai tenant đồng thời.
