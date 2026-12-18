import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import {
  accessDenied,
  experimentsApi,
} from "@/features/experiments/api/experimentsApi";
import { experimentsQueryKeys } from "@/features/experiments/queryKeys";
import type { ResilienceExecution } from "@/features/experiments/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Table } from "@/shared/components/data-display/Table";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Checkbox } from "@/shared/components/ui/Checkbox";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";

const activeStates = new Set(["queued", "running", "stopping"]);

function stateBadgeVariant(state: ResilienceExecution["state"]) {
  if (state === "completed") return "success" as const;
  if (state === "failed") return "danger" as const;
  if (state === "running") return "info" as const;
  if (state === "stopping" || state === "queued") return "warning" as const;
  return "neutral" as const;
}

export function ResilienceOperatorPanel({ enabled = true }: { enabled?: boolean }) {
  const { t } = useTranslation("experiments");
  const client = useQueryClient();
  const query = useQuery({
    queryKey: experimentsQueryKeys.resilienceOperator(),
    queryFn: ({ signal }) => experimentsApi.resilienceOperator(signal),
    enabled,
    retry: false,
    refetchInterval: ({ state }) =>
      Array.isArray(state.data?.executions) &&
      state.data.executions.some((e) => activeStates.has(e.state))
        ? 3000
        : false,
  });

  const [projectId, setProjectId] = useState("");
  const [variant, setVariant] = useState("");
  const [seed, setSeed] = useState("1");
  const [revision, setRevision] = useState("operator-lab");
  const [warmup, setWarmup] = useState(false);
  const [confirmStart, setConfirmStart] = useState(false);
  const [confirmStop, setConfirmStop] = useState<ResilienceExecution | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Hidden completely for non-operators (401/403) or unexpected payloads.
  if (
    query.isPending ||
    query.isError ||
    !query.data ||
    !Array.isArray(query.data.executions) ||
    !Array.isArray(query.data.approved_variants)
  ) {
    if (accessDenied(query.error)) return null;
    return null;
  }

  const data = query.data;
  const availableVariants = data.approved_variants.filter((v) => v.available);
  const effectiveProjectId = projectId || data.target_projects[0]?.id || "";
  const effectiveVariant = variant || availableVariants[0]?.variant || "";
  const hasActive = data.executions.some((e) => activeStates.has(e.state));

  async function refresh() {
    await Promise.all([
      client.invalidateQueries({
        queryKey: experimentsQueryKeys.resilienceOperator(),
      }),
      client.invalidateQueries({
        queryKey: experimentsQueryKeys.resilienceAll,
      }),
    ]);
  }

  async function startExecution() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await experimentsApi.startResilienceExecution({
        project_id: effectiveProjectId,
        variant: effectiveVariant,
        seed: Math.max(1, Number(seed) || 1),
        revision: revision.trim() || "operator-lab",
        warmup,
      });
      setNotice(t("resilience.operator.started"));
      await refresh();
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("resilience.error")));
    } finally {
      setBusy(false);
      setConfirmStart(false);
    }
  }

  async function stopExecution(exec: ResilienceExecution) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await experimentsApi.stopResilienceExecution(exec.id);
      setNotice(t("resilience.operator.stopRequested"));
      await refresh();
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("resilience.error")));
    } finally {
      setBusy(false);
      setConfirmStop(null);
    }
  }

  async function confirmCleanup(exec: ResilienceExecution) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await experimentsApi.confirmResilienceCleanup(
        exec.id,
        t("resilience.operator.cleanupConfirmedNote"),
      );
      setNotice(t("resilience.operator.cleanupConfirmed"));
      await refresh();
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("resilience.error")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-4 p-5" data-testid="resilience-operator-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-style-heading">
            {t("resilience.operator.title")}
          </h2>
          <p className="text-style-body text-color-muted-foreground">
            {t("resilience.operator.description")}
          </p>
        </div>
        <Badge variant={data.enabled ? "warning" : "neutral"}>
          {data.enabled
            ? t("resilience.operator.enabled")
            : t("resilience.operator.disabled")}
        </Badge>
      </div>

      {!data.enabled && (
        <Callout
          variant="info"
          title={t("resilience.operator.disabledHint")}
        />
      )}
      {error && <Callout variant="danger" title={error} />}
      {notice && <Callout variant="success" title={notice} />}

      {data.enabled && (
        <div className="space-y-3 rounded-control border border-border p-4">
          {data.target_projects.length === 0 ? (
            <Callout
              variant="warning"
              title={t("resilience.operator.noTargetTitle")}
              description={t("resilience.operator.noTargetDescription")}
            />
          ) : (
            <>
              <div className="grid gap-3 md:grid-cols-4">
                <Select
                  label={t("resilience.operator.targetProject")}
                  value={effectiveProjectId}
                  onChange={setProjectId}
                  options={data.target_projects.map((p) => ({
                    value: p.id,
                    label: p.name,
                  }))}
                />
                <Select
                  label={t("resilience.operator.approvedVariant")}
                  value={effectiveVariant}
                  onChange={setVariant}
                  options={availableVariants.map((v) => ({
                    value: v.variant,
                    label: `G${v.group} · ${v.variant}`,
                  }))}
                />
                <Input
                  type="number"
                  min={1}
                  label={t("resilience.operator.seed")}
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                />
                <Input
                  label={t("resilience.operator.revision")}
                  value={revision}
                  onChange={(e) => setRevision(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Checkbox
                  checked={warmup}
                  onCheckedChange={setWarmup}
                  label={t("resilience.operator.warmup")}
                />
                <Button
                  variant="primary"
                  disabled={
                    busy ||
                    hasActive ||
                    !effectiveProjectId ||
                    !effectiveVariant
                  }
                  onClick={() => setConfirmStart(true)}
                >
                  {t("resilience.operator.runAction")}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {data.executions.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-style-body-strong">
            {t("resilience.operator.executionsTitle")}
          </h3>
          <Table
            data={data.executions}
            getRowId={(row) => row.id}
            columns={[
              {
                header: t("variant"),
                accessorFn: (row) => `${row.variant} (s${row.seed})`,
              },
              {
                header: t("resilience.outcome"),
                cell: ({ row: { original } }) => (
                  <Badge variant={stateBadgeVariant(original.state)}>
                    {t(`resilience.operator.states.${original.state}`)}
                  </Badge>
                ),
              },
              {
                header: t("resilience.operator.cleanup"),
                cell: ({ row: { original } }) => (
                  <Badge
                    variant={original.cleanup_verified ? "success" : "warning"}
                  >
                    {original.cleanup_verified
                      ? t("resilience.operator.cleanupVerified")
                      : t("resilience.operator.cleanupPending")}
                  </Badge>
                ),
              },
              {
                header: t("resilience.operator.actions"),
                id: "actions",
                cell: ({ row: { original } }) => (
                  <div className="flex flex-wrap items-center gap-2">
                    {activeStates.has(original.state) && (
                      <Button
                        size="sm"
                        variant="danger-outline"
                        disabled={busy || original.stop_requested}
                        onClick={() => setConfirmStop(original)}
                      >
                        {t("resilience.operator.stop")}
                      </Button>
                    )}
                    {!activeStates.has(original.state) &&
                      !original.cleanup_verified && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => void confirmCleanup(original)}
                        >
                          {t("resilience.operator.confirmCleanup")}
                        </Button>
                      )}
                    {original.result_run_id && (
                      <Link
                        to={routes.resilienceRun(original.result_run_id)}
                        className="text-style-body text-color-primary underline underline-offset-4"
                      >
                        {t("resilience.operator.viewEvidence")}
                      </Link>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      <ConfirmDialog
        open={confirmStart}
        title={t("resilience.operator.confirmRunTitle")}
        description={t("resilience.operator.confirmRunDescription", {
          variant: effectiveVariant,
        })}
        confirmText={t("resilience.operator.runAction")}
        tone="danger"
        loading={busy}
        onConfirm={() => void startExecution()}
        onCancel={() => setConfirmStart(false)}
      />

      {confirmStop && (
        <ConfirmDialog
          open
          title={t("resilience.operator.stop")}
          description={t("resilience.operator.confirmStopDescription", {
            variant: confirmStop.variant,
          })}
          confirmText={t("resilience.operator.stop")}
          tone="danger"
          loading={busy}
          onConfirm={() => void stopExecution(confirmStop)}
          onCancel={() => setConfirmStop(null)}
        />
      )}
    </Card>
  );
}
