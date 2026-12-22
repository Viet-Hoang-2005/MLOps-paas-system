import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useProjectVersions } from "@/features/evolution/hooks/useProjectVersions";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { routes } from "@/app/router/paths";
import { ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import type { SetupCheck } from "@/features/ct/workspaceTypes";

export function CtSetup({
  projectId,
  versionId: controlledVersionId,
  onVersionChange,
}: {
  projectId: string;
  versionId?: string;
  onVersionChange?: (versionId: string) => void;
}) {
  const { t } = useCtFormatters();
  const versions = useProjectVersions(projectId);
  const [uncontrolledVersionId, setUncontrolledVersionId] = useState("");
  const versionId = controlledVersionId ?? uncontrolledVersionId;
  const setVersionId = onVersionChange ?? setUncontrolledVersionId;
  const readiness = useQuery({
    queryKey: ctQueryKeys.setup(projectId, versionId || undefined),
    queryFn: ({ signal }) =>
      ctWorkspaceApi.setup(projectId, versionId || undefined, signal),
    enabled: !!projectId,
    retry: false,
  });

  function actionLink(action: SetupCheck["action"]): string | null {
    if (!action) return null;
    if (action === "deployments")
      return `${routes.projects}/${projectId}/deployment`;
    if (action === "datasets") return "?tab=datasets";
    if (action === "evolution")
      return `${routes.projects}/${projectId}/evolution`;
    return null;
  }

  return (
    <Card as="section" padding="md" className="flex flex-col min-w-0 gap-page">
      <Title
        title={t("setup.title")}
        description={t("setup.description")}
        className="mb-0"
        action={
          <div className="w-full sm:w-72">
            <Select
              size="md"
              value={versionId}
              placeholder={t("setup.activeChampion")}
              disabled={versions.isPending}
              options={[
                { value: "", label: t("setup.activeChampion") },
                ...(versions.data ?? [])
                  .filter((item) => !item.deletion_requested)
                  .map((item) => ({
                    value: item.id,
                    label: item.version,
                  })),
              ]}
              onChange={setVersionId}
            />
          </div>
        }
      />

      {readiness.isPending && <Loading className="min-h-40" />}
      {readiness.isError && (
        <Callout
          variant="danger"
          title={getApiErrorMessage(readiness.error, t("self.error"))}
        />
      )}

      {readiness.data && (
        <>
          <Table<SetupCheck>
            columns={[
              {
                id: "check",
                header: t("setup.columns.check"),
                cell: ({ row }) => (
                  <span className="text-style-body-strong text-color-foreground">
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
                    <Button asChild size="inline" variant="link">
                      <Link to={href}>
                        {t(`setup.actions.${row.original.action}`)}
                      </Link>
                    </Button>
                  );
                },
              },
            ]}
            data={readiness.data.checks}
          />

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
        </>
      )}
    </Card>
  );
}
