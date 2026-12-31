export const notificationsEn = {
  "title": "Notifications",
  "pageDescription": "Track alerts, job updates, drift detections, and Continuous Training events across your projects.",
  "searchPlaceholder": "Search notifications...",
  "actions": {
    "markAllAsRead": "Mark all as read",
    "markAsRead": "Mark as read",
    "alreadyRead": "Already read",
    "delete": "Delete notification",
    "viewAll": "View all notifications"
  },
  "readStatus": {
    "all": "All statuses",
    "unread": "Unread",
    "read": "Read"
  },
  "filters": {
    "all": "All types",
    "project": "Model Project",
    "training": "Training",
    "build": "Build",
    "deployment": "Deployment",
    "drift": "Data Drift",
    "alert": "Alerts"
  },
  "types": {
    "training": "Training",
    "build": "Build",
    "deployment": "Deployment",
    "drift": "Data Drift",
    "alert": "Alert",
    "system": "System",
    "project": "Model Project"
  },
  "badges": {
    "created": "Created",
    "metadata_updated": "Metadata updated",
    "preview_updated": "Preview updated",
    "deleted": "Deleted",
    "ready": "Ready",
    "completed": "Completed",
    "succeeded": "Succeeded",
    "failed": "Failed",
    "cancelled": "Cancelled",
    "expired": "Expired",
    "healthy": "Healthy",
    "drift_detected": "Drift detected",
    "gate_pass": "Gate pass",
    "gate_fail": "Gate fail",
    "gate_hold": "Gate hold",
    "gate_error": "Gate error",
    "approval_needed": "Approval needed",
    "labels_needed": "Labels needed",
    "applied": "Applied",
    "rolled_back": "Rolled back",
    "rollback_failed": "Action needed"
  },
  "status": {
    "unread": "Unread",
    "unreadCount": "unread",
    "loading": "Loading notifications...",
    "emptyTitle": "No notifications",
    "emptyDescription": "You're all caught up with the latest updates.",
    "emptyFiltered": "No notifications match the selected filter."
  },
  "pagination": {
    "prev": "Previous",
    "next": "Next",
    "showing": "Showing {{count}} notifications"
  }
} as const;
