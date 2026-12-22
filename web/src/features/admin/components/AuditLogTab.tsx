import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { adminApi } from "@/features/admin/api/adminApi";
import { adminQueryKeys } from "@/features/admin/queryKeys";
import { Pagination } from "@/shared/components/data-display/Pagination";
import { Table } from "@/shared/components/data-display/Table";
import { Loading } from "@/shared/components/feedback/Loading";
import { Badge } from "@/shared/components/ui/Badge";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";

const actionOptions = [
  "plan.create",
  "plan.update",
  "plan.assign",
  "user.permissions.update",
  "retention.update",
  "retention.cleanup",
  "rq2.execution.start",
  "rq2.execution.stop",
  "rq2.execution.confirm_cleanup",
] as const;

const targetOptions = [
  "ReplayPlan",
  "Account",
  "PlatformRetentionPolicy",
  "ResilienceExecution",
] as const;

export function AuditLogTab() {
  const { t, i18n } = useTranslation("admin");
  const [action, setAction] = useState("");
  const [targetType, setTargetType] = useState("");
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: adminQueryKeys.auditLogs({ action, targetType, page }),
    queryFn: ({ signal }) =>
      adminApi.auditLogs({ action, targetType, page }, signal),
  });

  return (
    <div className="flex flex-col gap-section">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 className="text-style-heading">{t("audit.title")}</h3>
        <div className="flex flex-wrap gap-3">
          <div className="w-52">
            <Select
              label={t("audit.filterAction")}
              value={action}
              onChange={(val) => {
                setAction(val);
                setPage(1);
              }}
              options={[
                { value: "", label: t("audit.all") },
                ...actionOptions.map((a) => ({ value: a, label: a })),
              ]}
            />
          </div>
          <div className="w-52">
            <Select
              label={t("audit.filterTarget")}
              value={targetType}
              onChange={(val) => {
                setTargetType(val);
                setPage(1);
              }}
              options={[
                { value: "", label: t("audit.all") },
                ...targetOptions.map((item) => ({ value: item, label: item })),
              ]}
            />
          </div>
        </div>
      </div>

      {query.isPending ? (
        <Loading className="min-h-40" />
      ) : (
        <Card className="flex flex-col gap-group p-4">
          <Table
            data={query.data?.items ?? []}
            getRowId={(row) => row.id}
            emptyMessage={t("audit.empty")}
            columns={[
              {
                header: t("audit.timestamp"),
                accessorFn: (row) =>
                  new Date(row.created_at).toLocaleString(i18n.language),
              },
              { header: t("audit.actor"), accessorKey: "actor_email" },
              {
                header: t("audit.action"),
                cell: ({ row: { original } }) => (
                  <Badge variant="neutral">{original.action}</Badge>
                ),
              },
              {
                header: t("audit.target"),
                accessorFn: (row) =>
                  row.target_id
                    ? `${row.target_type} · ${row.target_id.slice(0, 12)}`
                    : row.target_type,
              },
              { header: t("audit.summary"), accessorKey: "summary" },
            ]}
          />
          {query.data && query.data.total_pages > 1 && (
            <Pagination
              page={query.data.page}
              totalPages={query.data.total_pages}
              onPageChange={setPage}
            />
          )}
        </Card>
      )}
    </div>
  );
}
