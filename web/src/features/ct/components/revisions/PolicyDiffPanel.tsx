import { useQuery } from "@tanstack/react-query";
import { CtContent } from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { Table } from "@/shared/components/data-display/Table";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import type { ConfigRevision } from "@/features/ct/workspaceTypes";

export function PolicyDiffPanel({
  projectId,
  selectedId,
  fromId,
  prior,
  revisionLabel,
  onSelectFrom,
}: {
  projectId: string;
  selectedId: string;
  fromId: string;
  prior: ConfigRevision[];
  revisionLabel: (r: ConfigRevision) => string;
  onSelectFrom: (id: string) => void;
}) {
  const { t } = useCtFormatters();
  const compared = useQuery({
    queryKey: ctQueryKeys.revisionDiff(projectId, fromId, selectedId),
    queryFn: ({ signal }) =>
      ctWorkspaceApi.diff(projectId, fromId, selectedId, signal),
    enabled: !!fromId && !!selectedId,
  });

  function formatParameter(pointer: string) {
    const normalized = pointer
      .replace(/^\/+/, "")
      .replaceAll("/", "_");
    return t(`self.params.${normalized}.name`, { defaultValue: pointer });
  }

  function formatDiffValue(val: unknown) {
    if (val === null || val === undefined) return "—";
    if (typeof val === "string") {
      return t(`self.options.${val}`, { defaultValue: val });
    }
    return JSON.stringify(val);
  }

  return (
    <Card padding="md" className="flex flex-col min-w-0 gap-section">
      <div className="max-w-md">
        <Select
          size="md"
          label={t("self.compareFrom")}
          value={fromId}
          onChange={onSelectFrom}
          options={prior.map((r) => ({
            label: revisionLabel(r),
            value: r.id,
          }))}
        />
      </div>
      <CtContent query={compared}>
        {(diff) => (
          <Table
            data={diff.changes}
            emptyMessage={t("self.identical")}
            columns={[
              {
                id: "parameter",
                header: t("self.parameter"),
                cell: ({ row }) => (
                  <div className="min-w-0">
                    <div className="text-style-body-strong text-color-foreground">
                      {formatParameter(row.original.path)}
                    </div>
                    <code className="font-mono text-style-code-sm text-color-muted-foreground">
                      {row.original.path}
                    </code>
                  </div>
                ),
              },
              {
                id: "before",
                header: t("self.before"),
                cell: ({ row }) => (
                  <code className="font-mono wrap-anywhere text-style-code-sm text-color-muted-foreground">
                    {formatDiffValue(row.original.before)}
                  </code>
                ),
              },
              {
                id: "after",
                header: t("self.after"),
                cell: ({ row }) => (
                  <code className="font-mono wrap-anywhere text-style-code-sm text-color-foreground">
                    {formatDiffValue(row.original.after)}
                  </code>
                ),
              },
            ]}
          />
        )}
      </CtContent>
    </Card>
  );
}
