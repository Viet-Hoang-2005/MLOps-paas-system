import { useState } from "react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Checkbox } from "@/shared/components/ui/Checkbox";
import {
  matrixApi,
  type CompareRunsResponse,
} from "./matrixApi";
import { replayFinished, type ReplaySession } from "./replayApi";

export function CompareRuns({
  sessions,
  openSession,
}: {
  sessions: ReplaySession[];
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
    <div className="min-w-0 space-y-5" data-testid="compare-runs">
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-style-heading">{t("r3.compare.title")}</h3>
            <p className="text-style-body text-color-muted-foreground">
              {t("r3.compare.description")}
            </p>
          </div>
          <Button
            variant="primary"
            disabled={busy || selectedIds.length < 2}
            onClick={() => void compare()}
          >
            {t("r3.compare.action", { count: selectedIds.length })}
          </Button>
        </div>

        {error && <Callout variant="danger" title={error} />}

        <div className="grid gap-2 md:grid-cols-2">
          {finished.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between gap-2 rounded-control border border-border p-3"
            >
              <Checkbox
                checked={selectedIds.includes(s.id)}
                onCheckedChange={(checked) => toggle(s.id, checked)}
                label={`${s.id.slice(0, 8)} · #${s.run_number} (${s.cursor}/${s.total_windows})`}
              />
              <Button
                variant="link"
                size="inline"
                onClick={() => openSession(s.id, true)}
              >
                {t("r3.openSession")}
              </Button>
            </div>
          ))}
        </div>
      </Card>

      {result && (
        <Card className="space-y-4 p-5">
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
            columns={[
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
