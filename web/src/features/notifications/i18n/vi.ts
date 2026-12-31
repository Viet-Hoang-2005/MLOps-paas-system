export const notificationsVi = {
  "title": "Thông báo",
  "pageDescription": "Theo dõi cảnh báo, cập nhật tác vụ, phát hiện lệch dữ liệu và sự kiện Huấn luyện liên tục (CT) trên các dự án.",
  "searchPlaceholder": "Tìm kiếm thông báo...",
  "actions": {
    "markAllAsRead": "Đánh dấu tất cả đã đọc",
    "markAsRead": "Đánh dấu đã đọc",
    "alreadyRead": "Đã đọc",
    "delete": "Xóa thông báo",
    "viewAll": "Xem tất cả thông báo"
  },
  "readStatus": {
    "all": "Tất cả",
    "unread": "Chưa đọc",
    "read": "Đã đọc"
  },
  "filters": {
    "all": "Tất cả",
    "project": "Dự án mô hình",
    "training": "Huấn luyện",
    "build": "Đóng gói Image",
    "deployment": "Triển khai",
    "drift": "Lệch dữ liệu",
    "alert": "Cảnh báo"
  },
  "types": {
    "training": "Huấn luyện",
    "build": "Đóng gói Image",
    "deployment": "Triển khai",
    "drift": "Lệch dữ liệu",
    "alert": "Cảnh báo",
    "system": "Hệ thống",
    "project": "Dự án mô hình"
  },
  "badges": {
    "created": "Đã tạo",
    "metadata_updated": "Đã cập nhật metadata",
    "preview_updated": "Đã cập nhật preview",
    "deleted": "Đã xóa",
    "ready": "Sẵn sàng",
    "completed": "Hoàn thành",
    "succeeded": "Thành công",
    "failed": "Thất bại",
    "cancelled": "Đã hủy",
    "expired": "Hết hạn",
    "healthy": "Không lệch dữ liệu",
    "drift_detected": "Phát hiện lệch dữ liệu",
    "gate_pass": "Đạt cổng đánh giá",
    "gate_fail": "Không đạt cổng",
    "gate_hold": "Tạm dừng cổng",
    "gate_error": "Lỗi cổng đánh giá",
    "approval_needed": "Cần phê duyệt",
    "labels_needed": "Cần nhãn dữ liệu",
    "applied": "Đã áp dụng",
    "rolled_back": "Đã hoàn tác",
    "rollback_failed": "Cần xử lý"
  },
  "status": {
    "unread": "Chưa đọc",
    "unreadCount": "chưa đọc",
    "loading": "Đang tải thông báo...",
    "emptyTitle": "Không có thông báo nào",
    "emptyDescription": "Bạn đã cập nhật tất cả các thông báo mới nhất.",
    "emptyFiltered": "Không tìm thấy thông báo nào phù hợp với bộ lọc."
  },
  "pagination": {
    "prev": "Trang trước",
    "next": "Trang sau",
    "showing": "Hiển thị {{count}} thông báo"
  }
} as const;
