import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CtContent,
  CtMetadata,
} from "@/features/ct/components/CtContent";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Table } from "@/shared/components/data-display/Table";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Checkbox } from "@/shared/components/ui/Checkbox";
import { Divider } from "@/shared/components/ui/Divider";
import { Input } from "@/shared/components/ui/Input";
import { SegmentedControl } from "@/shared/components/ui/SegmentedControl";
import { Select } from "@/shared/components/ui/Select";
import {
  DISPLAY_NAME_MAX_LENGTH,
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import {
  comparisonMetrics,
  matrixApi,
  matrixFinished,
  type ComparisonMetric,
  type MatrixAction,
  type MatrixPreviewResponse,
  type MatrixScenarioVariant,
  type MatrixView,
  type MeanSd,
} from "@/features/ct/api/matrixApi";
import type { ExecutionMode } from "@/features/ct/api/replayApi";
import type { ConfigRevision } from "@/features/ct/workspaceTypes";
import { Plus, Search } from "lucide-react";

interface VariantDraft {
  key: string;
  title: string;
  executionMode: ExecutionMode;
  labelMode: "fixed_delay" | "dataset_column" | "never";
  delayMin: number;
  delayMax: number;
}

function defaultVariants(t: (key: string) => string): VariantDraft[] {
  return [
    {
      key: "immediate",
      title: t("r3.defaultImmediate"),
      executionMode: "record_only",
      labelMode: "fixed_delay",
      delayMin: 0,
      delayMax: 0,
    },
    {
      key: "delayed",
      title: t("r3.defaultDelayed"),
      executionMode: "record_only",
      labelMode: "fixed_delay",
      delayMin: 2,
      delayMax: 2,
    },
  ];
}

function matrixBadgeVariant(state: string) {
  if (state === "completed") return "success" as const;
  if (state === "failed") return "danger" as const;
  if (state === "running") return "info" as const;
  if (state === "pausing" || state === "paused" || state === "stopping")
    return "warning" as const;
  return "neutral" as const;
}

function parseSeedsInput(text: string): number[] {
  return text
    .split(/[,\s]+/)
    .map((part) => Number(part.trim()))
    .filter((num) => Number.isSafeInteger(num) && num >= 1 && num <= 2147483647);
}

export function MatrixWorkspace({
  projectId,
  revisions,
  candidateEnabled,
  openSession,
}: {
  projectId: string;
  revisions: ConfigRevision[];
  candidateEnabled: boolean;
  openSession: (sessionId: string, openReport?: boolean) => void;
}) {
  const { t, date, number, percent } = useCtFormatters();
  const client = useQueryClient();
  const eligible = revisions.filter(
    (rev) =>
      rev.document.mode === "replay" &&
      (rev.state === "published" || rev.state === "superseded") &&
      rev.baseline === "ready",
  );

  const [creating, setCreating] = useState(false);
  const [matrixSearch, setMatrixSearch] = useState("");
  const [selectedMatrixId, setSelectedMatrixId] = useState<string>("");
  const [baselineOverride, setBaselineOverride] = useState<string>("");
  const [metric, setMetric] = useState<ComparisonMetric>("mean_observed_error");
  const [detailTab, setDetailTab] = useState<"cells" | "summary" | "paired">(
    "cells",
  );
  const [confirmStop, setConfirmStop] = useState<MatrixView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Builder state
  const [title, setTitle] = useState(() => t("r3.defaultTitle"));
  const [selectedPolicyIds, setSelectedPolicyIds] = useState<string[]>(() =>
    eligible.slice(0, 2).map((r) => r.id),
  );
  const [baselinePolicyId, setBaselinePolicyId] = useState<string>(
    () => eligible[0]?.id ?? "",
  );
  const [variants, setVariants] = useState<VariantDraft[]>(() =>
    defaultVariants(t),
  );
  const [seedsText, setSeedsText] = useState("1701, 1702, 1703");
  const [maxRows, setMaxRows] = useState(2000);
  const [maxWindows, setMaxWindows] = useState(4);
  const [windowWallSeconds, setWindowWallSeconds] = useState(60);
  const [preview, setPreview] = useState<MatrixPreviewResponse | null>(null);
  const createIntent = useRef<{ sig: string; key: string } | null>(null);

  const listQuery = useQuery({
    queryKey: ctQueryKeys.replayMatrices(projectId),
    queryFn: ({ signal }) => matrixApi.list(projectId, signal),
    refetchInterval: ({ state }) =>
      state.data?.some((m) => !matrixFinished(m.state)) ? 2500 : false,
    retry: false,
  });

  const activeMatrixId =
    selectedMatrixId ||
    listQuery.data?.find((m) => !matrixFinished(m.state))?.id ||
    listQuery.data?.[0]?.id ||
    "";

  const detailQuery = useQuery({
    queryKey: ctQueryKeys.replayMatrixDetail(
      projectId,
      activeMatrixId,
      baselineOverride || undefined,
    ),
    queryFn: ({ signal }) =>
      matrixApi.detail(activeMatrixId, baselineOverride || undefined, signal),
    enabled: Boolean(activeMatrixId) && !creating,
    refetchInterval: ({ state }) =>
      state.data && !matrixFinished(state.data.state) ? 2500 : false,
    retry: false,
  });

  function formatMetricValue(
    key: ComparisonMetric,
    value: number | null,
    signed = false,
  ) {
    if (value === null || value === undefined) return t("p4.report.unmeasured");
    const sign = signed && value > 0 ? "+" : "";
    if (key === "mean_observed_error" || key === "label_coverage") {
      return `${sign}${percent(value)}`;
    }
    return `${sign}${number(value)}`;
  }

  function formatMeanSd(
    key: ComparisonMetric,
    stat: MeanSd | undefined,
    signed = false,
  ) {
    if (!stat || stat.mean === null) return t("p4.report.unmeasured");
    const meanStr = formatMetricValue(key, stat.mean, signed);
    if (stat.sd === null) return meanStr;
    return `${meanStr} ± ${formatMetricValue(key, stat.sd, false)}`;
  }

  function buildPayload() {
    const seeds = parseSeedsInput(seedsText);
    const deadline = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const scenario_variants: MatrixScenarioVariant[] = variants.map((v) => ({
      key: v.key,
      title: v.title,
      execution_mode: candidateEnabled ? v.executionMode : "record_only",
      scoring: { source: "live_version", batch_size: 128, max_concurrency: 2 },
      event_clock: { start_at: "2026-01-01T00:00:00Z", seconds_per_sample: 10 },
      label_clock:
        v.labelMode === "fixed_delay"
          ? {
              mode: "fixed_delay",
              delay_windows_min: v.delayMin,
              delay_windows_max: Math.max(v.delayMin, v.delayMax),
            }
          : { mode: v.labelMode },
      pace: { mode: "continuous", window_wall_seconds: windowWallSeconds },
      limits: {
        max_rows: maxRows,
        max_windows: maxWindows,
        max_predictions: maxRows,
        deadline_at: deadline,
        max_wall_seconds: 86400,
      },
    }));
    const effectivePolicies = selectedPolicyIds.filter((id) =>
      eligible.some((r) => r.id === id),
    );
    const effectiveBaseline = effectivePolicies.includes(baselinePolicyId)
      ? baselinePolicyId
      : (effectivePolicies[0] ?? "");
    return {
      title: title.trim(),
      policy_revision_ids: effectivePolicies,
      baseline_policy_revision_id: effectiveBaseline,
      scenario_variants,
      seeds,
    };
  }

  async function runPreview() {
    setBusy(true);
    setError("");
    try {
      const result = await matrixApi.preview(projectId, buildPayload());
      setPreview(result);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }

  async function runCreate() {
    setBusy(true);
    setError("");
    try {
      const payload = buildPayload();
      const sig = JSON.stringify(payload);
      if (createIntent.current?.sig !== sig) {
        createIntent.current = { sig, key: crypto.randomUUID() };
      }
      const created = await matrixApi.create(
        projectId,
        payload,
        createIntent.current.key,
      );
      createIntent.current = null;
      setPreview(null);
      setCreating(false);
      setSelectedMatrixId(created.id);
      setBaselineOverride("");
      await client.invalidateQueries({
        queryKey: ctQueryKeys.replayMatrices(projectId),
      });
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }

  async function runCommand(matrix: MatrixView, action: MatrixAction) {
    setBusy(true);
    setError("");
    try {
      await matrixApi.command(matrix, action);
      await Promise.all([
        client.invalidateQueries({
          queryKey: ctQueryKeys.replayMatrices(projectId),
        }),
        client.invalidateQueries({
          queryKey: ctQueryKeys.replayMatrixDetail(
            projectId,
            matrix.id,
            baselineOverride || undefined,
          ),
        }),
        client.invalidateQueries({
          queryKey: ctQueryKeys.replaySessions(projectId),
        }),
      ]);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
      setConfirmStop(null);
    }
  }

  async function runExport(matrixId: string, format: "json" | "csv") {
    setBusy(true);
    setError("");
    try {
      await matrixApi.exportMatrix(
        matrixId,
        format,
        baselineOverride || undefined,
      );
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }

  function togglePolicy(id: string, checked: boolean) {
    setPreview(null);
    setSelectedPolicyIds((prev) => {
      const next = checked
        ? [...new Set([...prev, id])]
        : prev.filter((item) => item !== id);
      if (!next.includes(baselinePolicyId)) {
        setBaselinePolicyId(next[0] ?? "");
      }
      return next;
    });
  }

  function updateVariant(index: number, patch: Partial<VariantDraft>) {
    setPreview(null);
    setVariants((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  }

  function addVariant() {
    setPreview(null);
    const nextIdx = variants.length + 1;
    setVariants((prev) => [
      ...prev,
      {
        key: `s${nextIdx}`,
        title: t("r3.variantDefaultTitle", { index: nextIdx }),
        executionMode: "record_only",
        labelMode: "fixed_delay",
        delayMin: nextIdx,
        delayMax: nextIdx,
      },
    ]);
  }

  function removeVariant(index: number) {
    setPreview(null);
    setVariants((prev) => prev.filter((_, idx) => idx !== index));
  }

  const detail = detailQuery.data;

  return (
    <Stack
      gap="group"
      className="min-w-0 tabular-nums"
      data-testid="matrix-workspace"
    >
      <Title
        title={t("r3.title")}
        description={t("r3.description")}
        action={
          <Button
            variant={creating ? "secondary" : "primary"}
            icon={<Plus className="h-4 w-4" />}
            onClick={() => {
              setCreating((prev) => !prev);
              setError("");
            }}
          >
            {creating ? t("r3.backToList") : t("r3.newMatrix")}
          </Button>
        }
      />

      {error && <Callout variant="danger" title={error} />}

      {creating ? (
        <Card padding="md" className="flex flex-col gap-page">
          {eligible.length === 0 ? (
            <Placeholder
              title={t("r3.noEligibleRevisions")}
              description={t("r3.noEligibleRevisionsHint")}
            />
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                <Input
                  controlSize="lg"
                  maxLength={DISPLAY_NAME_MAX_LENGTH}
                  label={t("r3.matrixTitle")}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setPreview(null);
                  }}
                />
                <Input
                  controlSize="lg"
                  label={t("r3.seeds")}
                  helperText={t("r3.seedsHint")}
                  value={seedsText}
                  onChange={(e) => {
                    setSeedsText(e.target.value);
                    setPreview(null);
                  }}
                />
              </div>

              <div className="flex flex-col gap-inline">
                <p className="text-style-body-strong text-color-foreground">
                  {t("r3.selectPolicies")}
                </p>
                <div className="grid gap-2 md:grid-cols-2">
                  {eligible.map((rev) => (
                    <div
                      key={rev.id}
                      className="flex items-center justify-between gap-2 rounded-surface border border-border p-3"
                    >
                      <Checkbox
                        checked={selectedPolicyIds.includes(rev.id)}
                        onCheckedChange={(checked) =>
                          togglePolicy(rev.id, checked)
                        }
                        label={`v${rev.revision} · ${formatResourceLabel(rev.display_name ?? rev.document.title, rev.id)}`}
                      />
                      <Badge variant="neutral">
                        {t("r3.windowRowsBadge", {
                          rows: number(rev.document.window.size_rows),
                        })}
                      </Badge>
                    </div>
                  ))}
                </div>
                {selectedPolicyIds.length > 0 && (
                  <div className="max-w-sm pt-2">
                    <Select
                      size="lg"
                      label={t("r3.baselinePolicy")}
                      value={baselinePolicyId}
                      onChange={(value) => {
                        setBaselinePolicyId(value);
                        setPreview(null);
                      }}
                      options={eligible
                        .filter((r) => selectedPolicyIds.includes(r.id))
                        .map((r) => ({
                          value: r.id,
                          label: `v${r.revision} · ${formatResourceLabel(r.display_name ?? r.document.title, r.id)}`,
                        }))}
                    />
                  </div>
                )}
              </div>

              <Divider />
              <div className="flex flex-col gap-group">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-style-body-strong text-color-foreground">
                    {t("r3.scenarioVariants")}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={variants.length >= 6}
                    onClick={addVariant}
                  >
                    {t("r3.addVariant")}
                  </Button>
                </div>
                <div className="flex flex-col gap-group">
                  {variants.map((v, idx) => (
                    <div
                      key={`${v.key}-${idx}`}
                      className="grid gap-3 rounded-surface border border-border p-3 md:grid-cols-5"
                    >
                      <Input
                        controlSize="lg"
                        label={t("r3.variantKey")}
                        value={v.key}
                        onChange={(e) =>
                          updateVariant(idx, { key: e.target.value })
                        }
                      />
                      <Input
                        controlSize="lg"
                        label={t("r3.variantTitle")}
                        value={v.title}
                        onChange={(e) =>
                          updateVariant(idx, { title: e.target.value })
                        }
                      />
                      <Select
                        size="lg"
                        label={t("self.labelClock")}
                        value={v.labelMode}
                        onChange={(val) =>
                          updateVariant(idx, {
                            labelMode: val as VariantDraft["labelMode"],
                          })
                        }
                        options={[
                          {
                            value: "fixed_delay",
                            label: t("self.replayConsole.fixed_delay"),
                          },
                          {
                            value: "dataset_column",
                            label: t("self.replayConsole.dataset_column"),
                          },
                          {
                            value: "never",
                            label: t("p4.report.noLabelArrivals"),
                          },
                        ]}
                      />
                      {v.labelMode === "fixed_delay" ? (
                        <Input
                          controlSize="lg"
                          type="number"
                          min={0}
                          max={64}
                          label={t("r3.delayWindows")}
                          value={String(v.delayMin)}
                          onChange={(e) => {
                            const n = Math.max(0, Number(e.target.value) || 0);
                            updateVariant(idx, { delayMin: n, delayMax: n });
                          }}
                        />
                      ) : (
                        <div />
                      )}
                      <div className="flex items-end justify-end">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={variants.length <= 1}
                          onClick={() => removeVariant(idx)}
                        >
                          {t("r3.removeVariant")}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <Divider />
              <div className="grid gap-4 md:grid-cols-3">
                <Input
                  controlSize="lg"
                  type="number"
                  min={16}
                  label={t("r3.maxRows")}
                  value={String(maxRows)}
                  onChange={(e) => {
                    setMaxRows(Math.max(16, Number(e.target.value) || 16));
                    setPreview(null);
                  }}
                />
                <Input
                  controlSize="lg"
                  type="number"
                  min={1}
                  max={128}
                  label={t("r3.maxWindows")}
                  value={String(maxWindows)}
                  onChange={(e) => {
                    setMaxWindows(Math.max(1, Number(e.target.value) || 1));
                    setPreview(null);
                  }}
                />
                <Input
                  controlSize="lg"
                  type="number"
                  min={60}
                  label={t("r3.windowWallSeconds")}
                  value={String(windowWallSeconds)}
                  onChange={(e) => {
                    setWindowWallSeconds(
                      Math.max(60, Number(e.target.value) || 60),
                    );
                    setPreview(null);
                  }}
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  loading={busy}
                  disabled={busy || selectedPolicyIds.length === 0}
                  data-testid="matrix-preview-btn"
                  onClick={() => void runPreview()}
                >
                  {t("r3.previewEstimate")}
                </Button>
                <Button
                  variant="primary"
                  loading={busy}
                  disabled={busy || !preview?.valid}
                  data-testid="matrix-create-btn"
                  onClick={() => void runCreate()}
                >
                  {t("r3.createMatrix")}
                </Button>
              </div>

              {preview && (
                <div className="flex flex-col gap-group border-t border-border pt-4">
                  <Callout
                    variant={preview.valid ? "success" : "danger"}
                    title={
                      preview.valid
                        ? t("r3.previewValid", {
                            cells: preview.cell_count,
                            max: preview.max_cells,
                          })
                        : t("r3.previewInvalid")
                    }
                    description={
                      preview.errors.length > 0 ? (
                        <ul className="list-disc pl-4">
                          {preview.errors.slice(0, 6).map((err, i) => (
                            <li key={i}>{err.message}</li>
                          ))}
                        </ul>
                      ) : undefined
                    }
                  />
                  {preview.estimate && (
                    <CtMetadata
                      fields={[
                        [
                          t("r3.totalCells"),
                          `${number(preview.cell_count)} / ${number(preview.max_cells)}`,
                        ],
                        [
                          t("r3.totalWindows"),
                          number(preview.estimate.total_windows),
                        ],
                        [
                          t("r3.totalPredictions"),
                          number(preview.estimate.total_predictions),
                        ],
                        [
                          t("r3.estWallSeconds"),
                          number(preview.estimate.wall_seconds),
                        ],
                        [
                          t("r3.estVcpuSeconds"),
                          number(preview.estimate.vcpu_seconds),
                        ],
                      ]}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </Card>
      ) : (
        <CtContent query={listQuery}>
          {(matrices) =>
            matrices.length === 0 ? (
              <Placeholder
                title={t("r3.emptyTitle")}
                description={t("r3.emptyDescription")}
                action={
                  <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
                    {t("r3.newMatrix")}
                  </Button>
                }
              />
            ) : (
              <div className="flex flex-col gap-page">
                <div className="w-full sm:w-72">
                  <Input
                    controlSize="md"
                    icon={<Search className="h-4 w-4" />}
                    aria-label={t("fields.searchPlaceholder")}
                    placeholder={t("fields.searchPlaceholder")}
                    value={matrixSearch}
                    onChange={(event) => setMatrixSearch(event.target.value)}
                  />
                </div>
                <Card padding="sm">
                  <Table
                    data={
                      matrixSearch.trim()
                        ? matrices.filter((row) => {
                            const q = matrixSearch.trim().toLowerCase();
                            const name =
                              row.display_name ||
                              row.title ||
                              defaultDisplayName("matrix", row.id);
                            return (
                              name.toLowerCase().includes(q) ||
                              row.id.toLowerCase().includes(q)
                            );
                          })
                        : matrices
                    }
                    getRowId={(row) => row.id}
                    columns={[
                      {
                        header: t("r3.matrixTitle"),
                        cell: ({ row: { original } }) => (
                          <div className="flex items-center gap-2">
                            <Button
                              variant="link"
                              size="inline"
                              onClick={() => {
                                setSelectedMatrixId(original.id);
                                setBaselineOverride("");
                                setDetailTab("cells");
                              }}
                            >
                              {original.display_name ||
                                original.title ||
                                defaultDisplayName("matrix", original.id)}
                            </Button>
                            <EditableResourceName
                              mode="popover"
                              name={
                                original.display_name ||
                                original.title ||
                                defaultDisplayName("matrix", original.id)
                              }
                              isDefaultName={
                                original.is_default_name ??
                                !original.display_name
                              }
                              textClassName="sr-only"
                              onSave={async (nextName) => {
                                await matrixApi.renameMatrix(
                                  original.id,
                                  nextName,
                                );
                                await Promise.all([
                                  client.invalidateQueries({
                                    queryKey:
                                      ctQueryKeys.replayMatrices(projectId),
                                  }),
                                  client.invalidateQueries({
                                    queryKey: ctQueryKeys.replayMatrixDetail(
                                      projectId,
                                      original.id,
                                      baselineOverride || undefined,
                                    ),
                                  }),
                                ]);
                                toast.success(t("fields.matrixNameUpdated"));
                              }}
                            />
                          </div>
                        ),
                      },
                      {
                        header: t("fields.id"),
                        cell: ({ row: { original } }) => (
                          <ResourceId value={original.id} maxLength={8} />
                        ),
                      },
                      {
                        header: t("fields.status"),
                        cell: ({ row: { original } }) => (
                          <Badge variant={matrixBadgeVariant(original.state)}>
                            {t(`r3.states.${original.state}`)}
                          </Badge>
                        ),
                      },
                      {
                        header: t("r3.progress"),
                        accessorFn: (row) =>
                          `${row.counts.completed}/${row.counts.total}`,
                      },
                      {
                        header: t("r3.failedCount"),
                        accessorFn: (row) => number(row.counts.failed),
                      },
                      {
                        header: t("r3.createdAt"),
                        accessorFn: (row) => date(row.created_at),
                      },
                    ]}
                  />
                </Card>

                {detail && (
                  <Card padding="md" className="flex flex-col gap-page" data-testid="matrix-detail">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-col gap-tight">
                        <div className="flex flex-wrap items-center gap-2">
                          <EditableResourceName
                            name={
                              detail.display_name ||
                              detail.title ||
                              defaultDisplayName("matrix", detail.id)
                            }
                            isDefaultName={
                              detail.is_default_name ?? !detail.display_name
                            }
                            textClassName="text-style-heading text-color-foreground"
                            onSave={async (nextName) => {
                              await matrixApi.renameMatrix(detail.id, nextName);
                              await Promise.all([
                                client.invalidateQueries({
                                  queryKey:
                                    ctQueryKeys.replayMatrices(projectId),
                                }),
                                client.invalidateQueries({
                                  queryKey: ctQueryKeys.replayMatrixDetail(
                                    projectId,
                                    detail.id,
                                    baselineOverride || undefined,
                                  ),
                                }),
                              ]);
                              toast.success(t("fields.matrixNameUpdated"));
                            }}
                          />
                          <ResourceId value={detail.id} maxLength={8} />
                          <Badge variant={matrixBadgeVariant(detail.state)}>
                            {t(`r3.states.${detail.state}`)}
                          </Badge>
                        </div>
                        <ResourceId value={detail.checksum} />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {detail.allowed_actions.map((action) => (
                          <Button
                            key={action}
                            variant={
                              action === "stop"
                                ? "danger-outline"
                                : action === "start" || action === "resume"
                                  ? "primary"
                                  : "secondary"
                            }
                            loading={busy}
                            disabled={busy}
                            onClick={() =>
                              action === "stop"
                                ? setConfirmStop(detail)
                                : void runCommand(detail, action)
                            }
                          >
                            {t(`r3.actions.${action}`)}
                          </Button>
                        ))}
                        {(["json", "csv"] as const).map((format) => (
                          <Button
                            key={format}
                            variant="secondary"
                            loading={busy}
                            disabled={busy}
                            onClick={() => void runExport(detail.id, format)}
                          >
                            {t(`p4.report.export.${format}`)}
                          </Button>
                        ))}
                      </div>
                    </div>

                    {detail.error && (
                      <Callout variant="danger" title={detail.error} />
                    )}

                    <CtMetadata
                      fields={[
                        [
                          t("r3.progress"),
                          `${number(detail.counts.completed)} / ${number(detail.counts.total)}`,
                        ],
                        [t("r3.runningCount"), number(detail.counts.running)],
                        [t("r3.queuedCount"), number(detail.counts.queued)],
                        [t("r3.failedCount"), number(detail.counts.failed)],
                      ]}
                    />

                    <Divider />
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <SegmentedControl
                        value={detailTab}
                        onChange={setDetailTab}
                        options={[
                          { value: "cells", label: t("ui.matrixViews.cells") },
                          {
                            value: "summary",
                            label: t("ui.matrixViews.summary"),
                            disabled: !detail.comparison?.aggregated.length,
                          },
                          {
                            value: "paired",
                            label: t("ui.matrixViews.paired"),
                            disabled: !detail.comparison?.paired.length,
                          },
                        ]}
                      />
                      {detailTab !== "cells" && detail.comparison && (
                        <div className="flex flex-wrap gap-3">
                          <div className="w-full sm:w-52">
                            <Select
                              size="md"
                              label={t("r3.metricSelect")}
                              value={metric}
                              onChange={(val) =>
                                setMetric(val as ComparisonMetric)
                              }
                              options={comparisonMetrics.map((m) => ({
                                value: m,
                                label: t(`r3.metrics.${m}`),
                              }))}
                            />
                          </div>
                          <div className="w-full sm:w-56">
                            <Select
                              size="md"
                              label={t("r3.baselinePolicy")}
                              value={
                                baselineOverride ||
                                detail.baseline_policy_revision_id
                              }
                              onChange={(val) => setBaselineOverride(val)}
                              options={detail.spec.policy_revision_ids.map(
                                (pid) => {
                                  const sample = detail.cells?.find(
                                    (c) => c.policy_revision_id === pid,
                                  );
                                  return {
                                    value: pid,
                                    label: sample
                                      ? `v${sample.policy_revision_number} · ${sample.policy_title}`
                                      : pid.slice(0, 8),
                                  };
                                },
                              )}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {detailTab === "cells" && (
                      <Table
                        data={detail.cells ?? []}
                        getRowId={(row) => row.id}
                        pageSize={(detail.cells?.length ?? 0) > 15 ? 15 : undefined}
                        columns={[
                          {
                            header: t("r3.colPolicy"),
                            accessorFn: (row) =>
                              `v${row.policy_revision_number} · ${row.policy_title}`,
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
                            header: t("fields.status"),
                            cell: ({ row: { original } }) => (
                              <Badge variant={matrixBadgeVariant(original.state)}>
                                {t(`r3.states.${original.state}`)}
                              </Badge>
                            ),
                          },
                          {
                            header: t("r3.metrics.mean_observed_error"),
                            accessorFn: (row) =>
                              formatMetricValue(
                                "mean_observed_error",
                                row.summary?.mean_observed_error ?? null,
                              ),
                          },
                          {
                            header: t("r3.metrics.total_labels_used"),
                            accessorFn: (row) =>
                              formatMetricValue(
                                "total_labels_used",
                                row.summary?.total_labels_used ?? null,
                              ),
                          },
                          {
                            header: t("r3.colSession"),
                            cell: ({ row: { original } }) =>
                              original.session_id ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Button
                                    variant="link"
                                    size="inline"
                                    onClick={() =>
                                      openSession(
                                        original.session_id!,
                                        original.state === "completed",
                                      )
                                    }
                                  >
                                    {original.session_display_name ||
                                      t("r3.openSession")}
                                  </Button>
                                  <ResourceId
                                    value={original.session_id}
                                    maxLength={8}
                                  />
                                </div>
                              ) : (
                                <span className="text-color-muted-foreground">
                                  —
                                </span>
                              ),
                          },
                        ]}
                      />
                    )}

                    {detailTab === "summary" &&
                      detail.comparison &&
                      detail.comparison.aggregated.length > 0 && (
                        <Table
                          data={detail.comparison.aggregated}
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
                              header: t("r3.seedsCount"),
                              accessorFn: (row) =>
                                `${row.seed_count} (${row.seeds.join(", ")})`,
                            },
                            {
                              header: t(`r3.metrics.${metric}`),
                              accessorFn: (row) =>
                                formatMeanSd(metric, row.metrics[metric]),
                            },
                          ]}
                        />
                      )}

                    {detailTab === "paired" &&
                      detail.comparison &&
                      detail.comparison.paired.length > 0 && (
                        <Table
                          data={detail.comparison.paired}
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
                              header: t("r3.pairedSeeds"),
                              accessorFn: (row) =>
                                row.paired_seeds.join(", "),
                            },
                            {
                              header: t("r3.deltaMeanSd"),
                              accessorFn: (row) =>
                                formatMeanSd(metric, row.deltas[metric], true),
                            },
                          ]}
                        />
                      )}
                  </Card>
                )}
              </div>
            )
          }
        </CtContent>
      )}

      {confirmStop && (
        <ConfirmDialog
          open
          title={t("r3.actions.stop")}
          description={t("r3.confirmStop")}
          confirmText={t("r3.actions.stop")}
          tone="danger"
          loading={busy}
          onConfirm={() => void runCommand(confirmStop, "stop")}
          onCancel={() => setConfirmStop(null)}
        />
      )}
    </Stack>
  );
}
