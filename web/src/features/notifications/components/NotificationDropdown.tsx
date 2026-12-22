import { Bell, CheckCheck } from "lucide-react";
import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/shared/components/ui/DropdownMenu";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import {
  useDeleteNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadNotificationCount,
} from "@/features/notifications/hooks/useNotifications";
import { NotificationItemComponent } from "@/features/notifications/components/NotificationItem";

export const NotificationDropdown: React.FC = () => {
  const { t } = useTranslation("notifications");
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data: countData } = useUnreadNotificationCount();
  const unreadCount = countData?.unread_count ?? 0;
  const { data: listData, isLoading } = useNotifications({
    page_size: 5,
  });

  const { mutate: markRead } = useMarkNotificationRead();
  const { mutate: markAllRead, isPending: isMarkingAll } =
    useMarkAllNotificationsRead();
  const { mutate: deleteItem } = useDeleteNotification();
  const notifications = listData?.results ?? [];

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="secondary"
          className="relative"
          aria-label={t("title")}
          title={t("title")}
        >
          <Bell className="h-5 w-5" />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-style-micro text-color-danger-foreground shadow-control animate-in zoom-in-50 duration-200">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-100 p-0 outline-hidden sm:w-110 animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-style-overline uppercase text-color-muted-foreground">
              {t("title")}
            </span>
            {unreadCount > 0 && (
              <Badge variant="primary">
                {unreadCount} {t("status.unreadCount")}
              </Badge>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            icon={<CheckCheck className="h-3.5 w-3.5" />}
            disabled={unreadCount === 0 || isMarkingAll}
            onClick={() => markAllRead()}
          >
            {t("actions.markAllAsRead")}
          </Button>
        </div>

        <div className="custom-scrollbar flex max-h-95 flex-col gap-1.5 overflow-y-auto p-2">
          {isLoading ? (
            <Loading size="sm" text={t("status.loading")} className="py-8" />
          ) : notifications.length === 0 ? (
            <Placeholder
              compact
              icon={<Bell className="h-5 w-5" />}
              title={t("status.emptyTitle")}
              description={t("status.emptyDescription")}
              className="border-0 bg-transparent"
            />
          ) : (
            notifications.map((item) => (
              <NotificationItemComponent
                key={item.id}
                notification={item}
                isCompact
                onMarkRead={(id) => markRead(id)}
                onDelete={(id) => deleteItem(id)}
                onCloseDropdown={() => setOpen(false)}
              />
            ))
          )}
        </div>

        <div className="border-t border-border p-2">
          <Button
            variant="secondary"
            fullWidth
            className="h-9 justify-center"
            onClick={() => {
              setOpen(false);
              navigate("/dashboard/notifications");
            }}
          >
            {t("actions.viewAll")}
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
