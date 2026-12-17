import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { routes } from "@/app/router/paths";
import { useProjectVersions } from "@/features/evolution/hooks/useProjectVersions";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Table } from "@/shared/components/data-display/Table";
import { selfServiceApi } from "./api";
import type { SetupCheck } from "./types";

export function Setup({ projectId }: { projectId: string }) {
  const { t } = useCtFormatters();
  const versions = useProjectVersions(projectId);
  const [versionId, setVersionId] = useState("");
  const readiness = useQuery({
    queryKey: ctQueryKeys.setup(projectId, versionId || undefined),
    queryFn: ({ signal }) =>
      selfServiceApi.setup(projectId, versionId || undefined, signal),
    enabled: !!projectId,
  });

  function actionLink(action: SetupCheck["action"]) {
    if (action === "deployments") return routes.deployment;
    if (action === "evolution") return routes.evolution;
    if (action === "datasets") return `${routes.projectCt(projectId)}?tab=datasets`;
    return null;
  }

  return (
    <Card as="section" padding="md" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h2 className="text-style-section-title">{t("setup.title")}</h2>
          <p className="text-style-caption text-color-muted-foreground">
            {t("setup.description")}
          </p>
        </div>
        <div className="w-full sm:w-72">
          <Select
            label={t("setup.version")}
            value={versionId}
            disabled={versions.isPending}
            options={[
              { value: "", label: t("setup.activeChampion") },
              ...(versions.data ?? [])
                .filter((item) => !item.deletion_requested)
                .map((item) => ({
                  value: item.id,
                  label: `${item.version} (${item.flavor || "model"})`,
                })),
            ]}
            onChange={setVersionId}
          />
        </div>
      </div>

      {readiness.isPending && <Loading />}
      {readiness.isError && (
        <Placeholder
          variant="error"
          title={t("self.error")}
          onRetry={() => void readiness.refetch()}
        />
      )}
      {readiness.data && (
        <>
          <Callout
            variant={readiness.data.ready ? "success" : "warning"}
            title={
              readiness.data.ready
                ? t("setup.readyTitle", {
                    version: readiness.data.version?.version ?? "",
                  })
                : t("setup.notReadyTitle")
            }
            description={
              readiness.data.ready
                ? t("setup.readyDescription")
                : t("setup.notReadyDescription")
            }
          />
          <Table<SetupCheck>
            columns={[
              {
                id: "check",
                header: t("setup.columns.check"),
                cell: ({ row }) => (
                  <span className="font-medium">
                    {t(`setup.checks.${row.original.key}`)}
                    {row.original.optional ? ` (${t("setup.optional")})` : ""}
                  </span>
                ),
              },
              {
                id: "status",
                header: t("setup.columns.status"),
                cell: ({ row }) => (
                  <Badge
                    variant={
                      row.original.passed
                        ? "success"
                        : row.original.optional
                          ? "info"
                          : "danger"
                    }
                  >
                    {t(
                      row.original.passed
                        ? "setup.status.passed"
                        : row.original.optional
                          ? "setup.status.optional"
                          : "setup.status.missing",
                    )}
                  </Badge>
                ),
              },
              {
                id: "detail",
                header: t("setup.columns.detail"),
                cell: ({ row }) => (
                  <span className="text-color-muted-foreground">
                    {row.original.detail}
                  </span>
                ),
              },
              {
                id: "action",
                header: t("setup.columns.action"),
                cell: ({ row }) => {
                  const href = actionLink(row.original.action);
                  if (!href || !row.original.action) return "—";
                  return (
                    <Link to={href}>
                      <Button size="inline" variant="link">
                        {t(`setup.actions.${row.original.action}`)}
                      </Button>
                    </Link>
                  );
                },
              },
            ]}
            data={readiness.data.checks}
          />
        </>
      )}
    </Card>
  );
}
