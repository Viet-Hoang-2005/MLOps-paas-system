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
import { Checkbox } from "@/shared/components/ui/Checkbox";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { formatResourceLabel } from "@/shared/lib/resourceName";

const activeStates = new Set(["queued", "running", "stopping"]);

function stateBadgeVariant(state: ResilienceExecution["state"]) {
  if (state === "completed") return "success" as const;
  if (state === "failed") return "danger" as const;
  if (state === "running") return "info" as const;
  if (state === "stopping" || state === "queued") return "warning" as const;
  return "neutral" as const;
}

export function ResilienceOperatorPanel({
  enabled = true,
}: {
  enabled?: boolean;
}) {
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

  if (query.isPending) return null;
  if (query.isError) {
    if (accessDenied(query.error)) return null;
    return (
      <Callout
        variant="warning"
        title={t("ui.operatorLoadError")}
        description={getApiErrorMessage(query.error, "")}
        action={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void query.refetch()}
          >
            {t("common:actions.retry")}
          </Button>
        }
      />
    );
  }
  if (
    !query.data ||
    !Array.isArray(query.data.executions) ||
    !Array.isArray(query.data.approved_variants)
  ) {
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
    <div data-testid="resilience-operator-panel">
      <CollapsibleSection
        title={t("resilience.operator.title")}
        defaultOpen={hasActive || data.enabled}
        badge={
          <Badge variant={data.enabled ? "warning" : "neutral"}>
            {data.enabled
              ? t("resilience.operator.enabled")
              : t("resilience.operator.disabled")}
          </Badge>
        }
        contentClassName="flex flex-col gap-section"
      >
        {!data.enabled && (
          <Callout
            role="status"
            variant="info"
            title={t("resilience.operator.disabledHint")}
          />
        )}
        {error && <Callout variant="danger" title={error} />}
        {notice && <Callout role="status" variant="success" title={notice} />}

        {data.enabled && (
          <div className="flex flex-col gap-group rounded-surface border border-border p-4">
            {data.target_projects.length === 0 ? (
              <Callout
                role="status"
                variant="warning"
                title={t("resilience.operator.noTargetTitle")}
                description={t("resilience.operator.noTargetDescription")}
              />
            ) : (
              <>
                <div className="grid gap-3 md:grid-cols-4">
                  <Select
                    size="lg"
                    label={t("resilience.operator.targetProject")}
                    value={effectiveProjectId}
                    onChange={setProjectId}
                    options={data.target_projects.map((p) => ({
                      value: p.id,
                      label: formatResourceLabel(p.name, p.id),
                    }))}
                  />
                  <Select
                    size="lg"
                    label={t("resilience.operator.approvedVariant")}
                    value={effectiveVariant}
                    onChange={setVariant}
                    options={availableVariants.map((v) => ({
                      value: v.variant,
                      label: `G${v.group} · ${v.variant}`,
                    }))}
                  />
                  <Input
                    size="lg"
                    type="number"
                    min={1}
                    label={t("resilience.operator.seed")}
                    value={seed}
                    onChange={(e) => setSeed(e.target.value)}
                  />
                  <Input
                    size="lg"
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
                    loading={busy}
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
          <div className="flex flex-col gap-inline">
            <h3 className="text-style-body-strong text-color-foreground">
              {t("resilience.operator.executionsTitle")}
            </h3>
            <Table
              data={data.executions}
              getRowId={(row) => row.id}
              pageSize={data.executions.length > 10 ? 10 : undefined}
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
                      variant={
                        original.cleanup_verified ? "success" : "warning"
                      }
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
                            loading={busy}
                            disabled={busy}
                            onClick={() => void confirmCleanup(original)}
                          >
                            {t("resilience.operator.confirmCleanup")}
                          </Button>
                        )}
                      {original.result_run_id && (
                        <Button asChild variant="link" size="inline">
                          <Link
                            to={routes.resilienceRun(original.result_run_id)}
                          >
                            {t("resilience.operator.viewEvidence")}
                          </Link>
                        </Button>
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
          onCancel={() => {
            if (!busy) setConfirmStart(false);
          }}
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
            onCancel={() => {
              if (!busy) setConfirmStop(null);
            }}
          />
        )}
      </CollapsibleSection>
    </div>
  );
}
