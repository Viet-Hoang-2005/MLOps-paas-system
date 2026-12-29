import { useState } from "react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Checkbox } from "@/shared/components/ui/Checkbox";
import { matrixApi, type CompareRunsResponse } from "@/features/ct/api/matrixApi";
import {
  replayFinished,
  type ReplayScenarioItem,
  type ReplaySession,
} from "@/features/ct/api/replayApi";
import {
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";

export function CompareRuns({
  sessions,
  scenarios = [],
  openSession,
}: {
  sessions: ReplaySession[];
  scenarios?: ReplayScenarioItem[];
  openSession: (sessionId: string, openReport?: boolean) => void;
}) {
  const { t, number, percent } = useCtFormatters();
  const finished = sessions.filter((s) => replayFinished(s));
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    finished.slice(0, 2).map((s) => s.id),
  );
  const [result, setResult] = useState<CompareRunsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function toggle(id: string, checked: boolean) {
    setSelectedIds((prev) =>
      checked
        ? [...new Set([...prev, id])]
        : prev.filter((item) => item !== id),
    );
  }

  async function compare() {
    setBusy(true);
    setError("");
    try {
      const data = await matrixApi.compareSessions(selectedIds);
      setResult(data);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }

  if (finished.length < 2) {
    return (
      <Placeholder
        title={t("r3.compare.emptyTitle")}
        description={t("r3.compare.emptyDescription")}
      />
    );
  }

  return (
    <div className="flex flex-col min-w-0 gap-page tabular-nums" data-testid="compare-runs">
      <Card padding="md" gap="group">
        <Title
          title={t("r3.compare.title")}
          description={t("r3.compare.description")}
          action={
            <Button
              variant="primary"
              loading={busy}
              disabled={busy || selectedIds.length < 2}
              onClick={() => void compare()}
            >
              {t("r3.compare.action", { count: selectedIds.length })}
            </Button>
          }
        />

        {error && <Callout variant="danger" title={error} />}

        <div className="grid gap-2 md:grid-cols-2">
          {finished.map((s) => {
            const matchedScenario = scenarios.find(
              (item) => item.id === s.scenario_id,
            );
            const sessionLabel = formatResourceLabel(
              s.display_name ||
                s.scenario_display_name ||
                matchedScenario?.display_name ||
                matchedScenario?.document.title ||
                "",
              s.id,
            );
            return (
              <div
                key={s.id}
                className="flex items-center justify-between gap-2 rounded-surface border border-border p-3"
              >
                <div className="min-w-0 flex flex-col-1 gap-tight">
                  <Checkbox
                    checked={selectedIds.includes(s.id)}
                    onCheckedChange={(checked) => toggle(s.id, checked)}
                    label={`${sessionLabel} · #${s.run_number}`}
                  />
                  <div className="flex flex-wrap items-center gap-2 pl-6 text-style-caption text-color-muted-foreground">
                    <Badge
                      variant={
                        s.state === "completed"
                          ? "success"
                          : s.state === "failed"
                            ? "danger"
                            : "neutral"
                      }
                    >
                      {t("self.replayConsole.states." + s.state)}
                    </Badge>
                    <span>
                      {number(s.cursor)}/{number(s.total_windows)}
                    </span>
                  </div>
                </div>
                <Button
                  variant="link"
                  size="inline"
                  onClick={() => openSession(s.id, true)}
                >
                  {t("r3.openSession")}
                </Button>
              </div>
            );
          })}
        </div>
      </Card>

      {result && (
        <Card padding="md" gap="group">
          {!result.compatibility.compatible && (
            <Callout
              variant="warning"
              title={t("r3.compare.incompatibleTitle")}
              description={t("r3.compare.incompatibleDescription", {
                fields: [
                  ...new Set(
                    result.compatibility.incompatibilities.map((i) => i.field),
                  ),
                ].join(", "),
              })}
            />
          )}

          <Table
            data={result.sessions}
            getRowId={(row) => row.session_id}
            stickyFirstColumn
            columns={[
              {
                header: t("r3.colSession"),
                cell: ({ row: { original } }) => (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-style-body-strong text-color-foreground">
                      {original.session_display_name ||
                        defaultDisplayName("replay", original.session_id)}
                    </span>
                    <ResourceId value={original.session_id} maxLength={8} />
                  </div>
                ),
              },
              {
                header: t("r3.colPolicy"),
                accessorFn: (row) =>
                  row.policy_revision_number
                    ? `v${row.policy_revision_number} · ${row.policy_title}`
                    : row.policy_title,
              },
              {
                header: t("r3.colScenario"),
                accessorFn: (row) => row.scenario_title,
              },
              {
                header: t("p4.report.pinSeed"),
                accessorFn: (row) => number(row.seed),
              },
              {
                header: t("r3.metrics.mean_observed_error"),
                accessorFn: (row) =>
                  row.summary.mean_observed_error != null
                    ? percent(row.summary.mean_observed_error)
                    : t("p4.report.unmeasured"),
              },
              {
                header: t("r3.metrics.total_labels_used"),
                accessorFn: (row) => number(row.summary.total_labels_used),
              },
              {
                header: t("r3.metrics.retrain_triggers"),
                accessorFn: (row) => number(row.summary.retrain_triggers),
              },
              {
                header: t("r3.metrics.wall_seconds"),
                accessorFn: (row) => number(row.summary.wall_seconds),
              },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
