import { useTranslation } from "react-i18next";

import { Skeleton } from "@/shared/components/feedback/Skeleton";

export function RouteFallback() {
  const { t } = useTranslation("common");

  return (
    <div
      className="flex min-h-screen bg-background p-section md:p-page"
      role="status"
      aria-label={t("statuses.loadingPage")}
    >
      <div className="hidden w-18 shrink-0 rounded-surface bg-surface md:block xl:w-64" />
      <div className="flex flex-1 flex-col gap-page px-0 md:px-page">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-32 w-full" />
        <div className="grid gap-section lg:grid-cols-3">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      </div>
      <span className="sr-only">{t("statuses.loadingPage")}</span>
    </div>
  );
}
