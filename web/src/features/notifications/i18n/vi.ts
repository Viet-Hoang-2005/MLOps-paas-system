export const notificationsVi = {
  "title": "Thông báo",
  "pageDescription": "Theo dõi cảnh báo, cập nhật job, phát hiện drift và sự kiện Continuous Training trên các dự án.",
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
    "project": "Mô hình",
    "training": "Huấn luyện",
    "build": "Đóng gói",
    "deployment": "Triển khai",
    "drift": "Data Drift",
    "alert": "Cảnh báo"
  },
  "types": {
    "training": "Huấn luyện",
    "build": "Đóng gói",
    "deployment": "Triển khai",
    "drift": "Data Drift",
    "alert": "Cảnh báo",
    "system": "Hệ thống",
    "project": "Mô hình"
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
    "healthy": "Ổn định",
    "drift_detected": "Phát hiện sai lệch",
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
