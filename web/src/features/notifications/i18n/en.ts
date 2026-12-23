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
    "all": "All status",
    "unread": "Unread",
    "read": "Read"
  },
  "filters": {
    "all": "All types",
    "project": "Model",
    "training": "Training",
    "build": "Packaging",
    "deployment": "Deployment",
    "drift": "Data Drift",
    "alert": "Alerts"
  },
  "types": {
    "training": "Training",
    "build": "Packaging",
    "deployment": "Deployment",
    "drift": "Data Drift",
    "alert": "Alert",
    "system": "System",
    "project": "Model"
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
