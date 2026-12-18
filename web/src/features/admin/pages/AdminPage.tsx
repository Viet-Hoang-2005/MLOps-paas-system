import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { adminApi, isAdminDenied } from "@/features/admin/api/adminApi";
import { AccountsTab } from "@/features/admin/components/AccountsTab";
import { AuditLogTab } from "@/features/admin/components/AuditLogTab";
import { PlansTab } from "@/features/admin/components/PlansTab";
import { RetentionTab } from "@/features/admin/components/RetentionTab";
import { adminQueryKeys } from "@/features/admin/queryKeys";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageTabs } from "@/shared/components/layout/PageTabs";

const adminTabs = ["plans", "accounts", "retention", "audit"] as const;
type AdminTab = (typeof adminTabs)[number];

export default function AdminPage() {
  const { t } = useTranslation("admin");
  const [params, setParams] = useSearchParams();
  const accessCheck = useQuery({
    queryKey: adminQueryKeys.plans(),
    queryFn: ({ signal }) => adminApi.plans(signal),
    retry: false,
  });

  const rawTab = params.get("tab");
  const tab: AdminTab = adminTabs.includes(rawTab as AdminTab)
    ? (rawTab as AdminTab)
    : "plans";

  if (accessCheck.isPending) {
    return <Loading className="min-h-64" />;
  }

  const denied = isAdminDenied(accessCheck.error);

  if (denied || accessCheck.isError) {
    return (
      <div className="space-y-6">
        <PageHeader title={t("title")} />
        <Placeholder
          variant="error"
          title={denied ? t("deniedTitle") : t("error")}
          description={denied ? t("deniedDescription") : undefined}
        />
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6 tabular-nums">
      <div className="space-y-1">
        <PageHeader title={t("title")} />
        <p className="text-style-body text-color-muted-foreground">
          {t("subtitle")}
        </p>
      </div>
      <PageTabs
        bordered
        tabs={adminTabs.map((item) => ({
          label: t(`tabs.${item}`),
          isActive: tab === item,
          onClick: () => setParams({ tab: item }),
        }))}
      />
      {tab === "plans" && <PlansTab />}
      {tab === "accounts" && <AccountsTab />}
      {tab === "retention" && <RetentionTab />}
      {tab === "audit" && <AuditLogTab />}
    </div>
  );
}
