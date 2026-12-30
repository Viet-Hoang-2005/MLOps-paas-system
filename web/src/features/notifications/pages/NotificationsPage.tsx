import { Loading } from "@/shared/components/feedback/Loading";
import { FilterBar } from "@/shared/components/layout/FilterBar";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Pagination } from "@/shared/components/data-display/Pagination";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Button } from "@/shared/components/ui/Button";
import { Search } from "@/shared/components/ui/Search";
import { Select, type SelectOption } from "@/shared/components/ui/Select";
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Box,
  Check,
  CheckCheck,
  X,
  Cpu,
  Funnel,
  Inbox,
  Rocket,
} from "lucide-react";
import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { NotificationItemComponent } from "@/features/notifications/components/NotificationItem";
import {
  useDeleteNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadNotificationCount,
} from "@/features/notifications/hooks/useNotifications";
import type { NotificationType } from "@/features/notifications/types";

type ReadStatus = "all" | "unread" | "read";
type TypeFilter = "all" | NotificationType;

export default function NotificationsPage() {
  const { t } = useTranslation("notifications");
  const [readStatus, setReadStatus] = useState<ReadStatus>("all");
  const [selectedType, setSelectedType] = useState<TypeFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const filterParams = useMemo(() => {
    return {
      is_read:
        readStatus === "unread"
          ? false
          : readStatus === "read"
            ? true
            : undefined,
      type: selectedType !== "all" ? selectedType : undefined,
      search: searchQuery.trim() || undefined,
      page,
      page_size: pageSize,
    };
  }, [readStatus, selectedType, searchQuery, page]);

  const { data: listData, isLoading } = useNotifications(filterParams);
  const { data: countData } = useUnreadNotificationCount();
  const unreadCount = countData?.unread_count ?? 0;

  const { mutate: markRead } = useMarkNotificationRead();
  const { mutate: markAllRead, isPending: isMarkingAll } =
    useMarkAllNotificationsRead();
  const { mutate: deleteItem } = useDeleteNotification();
  const notifications = listData?.results ?? [];
  const totalCount = listData?.count ?? 0;
  const totalPages = Math.ceil(totalCount / pageSize);
  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
    setPage(1);
  };

  const readStatusOptions = useMemo<SelectOption[]>(
    () => [
      {
        value: "all",
        label: (
          <span className="flex items-center gap-2">
            <Inbox className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("readStatus.all")}</span>
          </span>
        ),
      },
      {
        value: "unread",
        label: (
          <span className="flex items-center gap-2">
            <X className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("readStatus.unread")}</span>
          </span>
        ),
      },
      {
        value: "read",
        label: (
          <span className="flex items-center gap-2">
            <Check className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("readStatus.read")}</span>
          </span>
        ),
      },
    ],
    [t],
  );

  const typeOptions = useMemo<SelectOption[]>(
    () => [
      {
        value: "all",
        label: (
          <span className="flex items-center gap-2">
            <Funnel className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("filters.all")}</span>
          </span>
        ),
      },
      {
        value: "project",
        label: (
          <span className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("filters.project")}</span>
          </span>
        ),
      },
      {
        value: "training",
        label: (
          <span className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("filters.training")}</span>
          </span>
        ),
      },
      {
        value: "build",
        label: (
          <span className="flex items-center gap-2">
            <Box className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("filters.build")}</span>
          </span>
        ),
      },
      {
        value: "deployment",
        label: (
          <span className="flex items-center gap-2">
            <Rocket className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("filters.deployment")}</span>
          </span>
        ),
      },
      {
        value: "drift",
        label: (
          <span className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("filters.drift")}</span>
          </span>
        ),
      },
      {
        value: "alert",
        label: (
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-color-foreground-muted" />
            <span>{t("filters.alert")}</span>
          </span>
        ),
      },
    ],
    [t],
  );

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    readStatus !== "all" ||
    selectedType !== "all";

  return (
    <PageStack fillHeight>
      <PageHeader
        title={t("title")}
        description={t("pageDescription")}
      />

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
        <FilterBar
          hasActiveFilters={hasActiveFilters}
          onReset={() => {
            setSearchQuery("");
            setReadStatus("all");
            setSelectedType("all");
            setPage(1);
          }}
        > 
          <div className="w-full sm:w-72">
            <Search
              placeholder={t("searchPlaceholder")}
              value={searchQuery}
              onChange={handleSearchChange}
              onClear={() => {
                setSearchQuery("");
                setPage(1);
              }}
            />
          </div>

          <div className="w-full sm:w-40 shrink-0">
            <Select
              size="md"
              className="text-style-body"
              value={readStatus}
              onChange={(val) => {
                setReadStatus(val as ReadStatus);
                setPage(1);
              }}
              options={readStatusOptions}
              placeholder={t("readStatus.all")}
            />
          </div>

          <div className="w-full sm:w-45 shrink-0">
            <Select
              size="md"
              className="text-style-body"
              value={selectedType}
              onChange={(val) => {
                setSelectedType(val as TypeFilter);
                setPage(1);
              }}
              options={typeOptions}
              placeholder={t("filters.all")}
            />
          </div>
        </FilterBar>
      
        <Button
            variant="primary"
            size="md"
            icon={<CheckCheck className="h-4 w-4" />}
            disabled={unreadCount === 0 || isMarkingAll}
            loading={isMarkingAll}
            onClick={() => markAllRead()}
          >
            {t("actions.markAllAsRead")}
        </Button>
      </div>

      {/* Notifications List */}
      <div className="flex flex-1 flex-col gap-3">
        {isLoading ? (
          <Loading size="lg" text={t("status.loading")} className="py-20" />
        ) : notifications.length === 0 ? (
          <Placeholder
            icon={<Bell className="h-6 w-6" />}
            title={
              searchQuery || readStatus !== "all" || selectedType !== "all"
                ? t("status.emptyFiltered")
                : t("status.emptyTitle")
            }
            description={t("status.emptyDescription")}
          />
        ) : (
          <div className="flex flex-col gap-group">
            {notifications.map((item) => (
              <NotificationItemComponent
                key={item.id}
                notification={item}
                onMarkRead={(id) => markRead(id)}
                onDelete={(id) => deleteItem(id)}
              />
            ))}
          </div>
        )}

        {totalPages > 1 && (
          <Pagination
            page={page}
            totalPages={totalPages}
            summary={t("pagination.showing", { count: totalCount })}
            onPageChange={setPage}
            className="mt-2 border-t border-border pt-4"
          />
        )}
      </div>
    </PageStack>
  );
}
