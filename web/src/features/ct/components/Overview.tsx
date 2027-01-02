import type { ColumnDef } from "@tanstack/react-table";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pause, Play } from "lucide-react";
import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { useLabelBudgets } from "@/features/ct/hooks/useCtQueries";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import type { CtOverview, LabelBudget } from "@/features/ct/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Badge } from "@/shared/components/ui/Badge";
import { toast } from "@/shared/lib/toastStore";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Select } from "@/shared/components/ui/Select";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import {
  Card,
  CardContent,
  CardHeader,
  CardSummary,
} from "@/shared/components/ui/Card";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Divider } from "@/shared/components/ui/Divider";
import { QualityTimeline } from "./Quality";
import {
  CtContent,
  CtDetailLink,
  CtStatusBadge,
} from "./CtContent";

export function Overview({
  projectId,
  data,
  canActivateLive = false,
  canAutoCutover = false,
  canLoadRevisions = false,
}: {
  projectId: string;
  data: Extract<CtOverview, { configured: true }>;
  canActivateLive?: boolean;
  canAutoCutover?: boolean;
  canLoadRevisions?: boolean;
}) {
  const { t, date, number } = useCtFormatters();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [liveBusy, setLiveBusy] = useState(false);
  const [selectedRevisionId, setSelectedRevisionId] = useState("");
  const [confirmAction, setConfirmAction] = useState<
    "activate" | "deactivate" | null
  >(null);
  const {
    episode_key,
    latest_window: window,
    latest_request: request,
    latest_run: run,
  } = data;
  const budgets = useLabelBudgets(projectId, episode_key, data.episode_active);
  const liveQuery = useQuery({
    queryKey: ctQueryKeys.liveStatus(projectId),
    queryFn: ({ signal }) => ctWorkspaceApi.liveStatus(projectId, signal),
    enabled: Boolean(projectId),
    retry: false,
    refetchInterval: (query) => (query.state.data?.active ? 5000 : false),
  });
  const live = liveQuery.data;
  const revisionsQuery = useQuery({
    queryKey: ctQueryKeys.revisions(projectId),
    queryFn: ({ signal }) => ctWorkspaceApi.revisions(projectId, signal),
    enabled: Boolean(
      projectId && live && canActivateLive && canLoadRevisions,
    ),
    retry: false,
  });
  const eligibleRevisions = (revisionsQuery.data ?? [])
    .filter(
      (rev) =>
        rev.state === "published" &&
        rev.document.mode === "live" &&
        rev.baseline === "ready" &&
        (rev.document.cutover.mode !== "automatic" || canAutoCutover),
    )
    .sort((a, b) => b.revision - a.revision);
  const eligibleRevision =
    eligibleRevisions.find((rev) => rev.id === selectedRevisionId) ??
    (live?.revision_id
      ? eligibleRevisions.find((rev) => rev.id === live.revision_id)
      : undefined) ??
    eligibleRevisions[0];
  const canActivate = Boolean(
    live &&
      canActivateLive &&
      eligibleRevision &&
      (!live.active || live.revision_id !== eligibleRevision.id),
  );
  const targetRevisionId = live?.revision_id || eligibleRevision?.id;
  const displayPolicyName =
    live?.revision_display_name ||
    eligibleRevision?.display_name ||
    t("liveCt.title");
  const isDefaultPolicyName =
    live?.revision_id && !live.revision_display_name
      ? true
      : eligibleRevision
        ? (eligibleRevision.is_default_name ?? !eligibleRevision.display_name)
        : false;
  const isViewingLiveEpisode = Boolean(
    live?.active && live.episode_key && live.episode_key === episode_key,
  );
  const displayEpisodeKey = episode_key || live?.episode_key;
  const shortenedEpisodeKey = displayEpisodeKey
    ? displayEpisodeKey.replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
        (uuid) => uuid.slice(0, 8),
      )
    : undefined;
  const handleToggleLive = async (action: "activate" | "deactivate") => {
    setLiveBusy(true);
    try {
      if (action === "activate" && eligibleRevision) {
        await ctWorkspaceApi.activateLive(projectId, eligibleRevision.id);
      } else if (action === "deactivate") {
        await ctWorkspaceApi.deactivateLive(projectId);
      }
      await Promise.all([
        client.invalidateQueries({
          queryKey: ctQueryKeys.liveStatus(projectId),
        }),
        client.invalidateQueries({
          queryKey: ctQueryKeys.project(projectId),
        }),
      ]);
      setConfirmAction(null);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t("errors.requestFailed")));
    } finally {
      setLiveBusy(false);
    }
  };
  const detail = (tab: string, id: string) =>
    `?${new URLSearchParams({ tab, id, episode_key, from: "overview" })}`;

  return (
    <>
      <Card as="section">
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={
              <span className="flex flex-wrap items-center gap-inline">
                {targetRevisionId && canLoadRevisions ? (
                  <EditableResourceName
                    mode="popover"
                    name={displayPolicyName}
                    isDefaultName={isDefaultPolicyName}
                    textClassName="text-style-section-title text-color-foreground"
                    onSave={async (nextName) => {
                      await ctWorkspaceApi.renameRevision(
                        projectId,
                        targetRevisionId,
                        nextName,
                      );
                      await Promise.all([
                        client.invalidateQueries({
                          queryKey: ctQueryKeys.liveStatus(projectId),
                        }),
                        client.invalidateQueries({
                          queryKey: ctQueryKeys.revisions(projectId),
                        }),
                      ]);
                      toast.success(t("fields.revisionNameUpdated"));
                    }}
                  />
                ) : (
                  <span className="min-w-0 wrap-anywhere">
                    {displayPolicyName}
                  </span>
                )}
                {displayEpisodeKey && (
                  <ResourceId
                    value={displayEpisodeKey}
                    display={shortenedEpisodeKey}
                    variant="badge"
                  />
                )}
                {live && (
                  <Badge variant={isViewingLiveEpisode ? "success" : "neutral"}>
                    {t(isViewingLiveEpisode ? "liveCt.active" : "liveCt.inactive")}
                  </Badge>
                )}
              </span>
            }
            action={
              live ? (
                <div className="flex flex-wrap items-center gap-2">
                  {canActivateLive && eligibleRevisions.length > 0 && (
                    <Select
                      aria-label={t("overview.policy")}
                      size="md"
                      className="w-56"
                      value={eligibleRevision?.id ?? ""}
                      disabled={live.active || liveBusy}
                      onChange={setSelectedRevisionId}
                      options={eligibleRevisions.map((rev) => ({
                        value: rev.id,
                        label: `#${rev.revision} · ${rev.display_name || defaultDisplayName("config", rev.id)}`,
                      }))}
                    />
                  )}
                  {canActivate && (
                    <Button
                      size="md"
                      icon={<Play className="h-4 w-4" />}
                      disabled={liveBusy}
                      onClick={() => setConfirmAction("activate")}
                    >
                      {t("liveCt.activate")}
                    </Button>
                  )}
                  {live.active && (
                    <Button
                      size="md"
                      variant="danger"
                      icon={<Pause className="h-4 w-4" />}
                      disabled={liveBusy}
                      onClick={() => setConfirmAction("deactivate")}
                    >
                      {t("liveCt.deactivate")}
                    </Button>
                  )}
                </div>
              ) : undefined
            }
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-page">
          {live?.baseline_stale && (
            <Callout variant="warning" title={t("liveCt.baselineStale")} />
          )}
          {live &&
            !live.active &&
            live.deactivated_reason === "champion_changed" && (
              <Callout variant="warning" title={t("liveCt.championChanged")} />
            )}
        <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem
            label={t("fields.champion")}
            value={
              <span title={data.champion_id ?? undefined}>
                {data.champion_version ?? data.champion_id ?? "—"}
              </span>
            }
          />
          <InfoItem
            label={t("overview.mode")}
            value={data.mode ? t(`overview.${data.mode}`) : "—"}
          />
          <InfoItem
            label={t("overview.policy")}
            value={
              <span title={data.policy_checksum ?? undefined}>
                {number(data.policy_version)}
              </span>
            }
          />
          <InfoItem
            label={t("overview.deadline")}
            value={date(data.deadline_at)}
          />
          <InfoItem
            label={t("overview.updated")}
            value={date(data.updated_at)}
          />
        </div>
        <Divider />
        <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem label={t("overview.latestWindow")}>
            {window ? (
              <div className="flex flex-wrap items-center gap-2">
                <CtDetailLink to={detail("windows", window.id)}>
                  {t("overview.window", { number: number(window.ordinal) })}
                </CtDetailLink>
                <CtStatusBadge status={window.status} />
              </div>
            ) : (
              <span className="text-color-muted-foreground">
                {t("windows.emptyTitle")}
              </span>
            )}
          </InfoItem>
          <InfoItem label={t("overview.latestRequest")}>
            {request ? (
              <div className="flex flex-wrap items-center gap-2">
                <CtDetailLink to={detail("labels", request.id)}>
                  {t("labels.request")} · {t(`purpose.${request.purpose}`)}
                </CtDetailLink>
                <CtStatusBadge status={request.status} />
              </div>
            ) : (
              <span className="text-color-muted-foreground">—</span>
            )}
          </InfoItem>
          <InfoItem label={t("overview.latestRun")}>
            {run ? (
              <div className="flex flex-wrap items-center gap-2">
                <CtDetailLink to={detail("runs", run.id)}>
                  {t("runs.run")}
                </CtDetailLink>
                <CtStatusBadge status={run.state} />
              </div>
            ) : (
              <span className="text-color-muted-foreground">—</span>
            )}
          </InfoItem>
        </div>
        {window?.status === "invalid" && (
          <Callout
            variant="warning"
            title={t("overview.invalidWindowTitle", {
              number: number(window.ordinal),
            })}
            description={t("overview.invalidWindowDescription")}
            action={
              <Button
                size="md"
                variant="primary"
                onClick={() => navigate(detail("windows", window.id))}
              >
                {t("overview.inspectWindow")}
              </Button>
            }
          />
        )}
        </CardContent>
      </Card>
      <CtContent query={budgets}>
        {({ results }) => {
          const budget = results.find((row) => row.episode_key === episode_key);
          return budget ? (
            <Budget budget={budget} />
          ) : (
            <Placeholder title={t("budget.empty")} />
          );
        }}
      </CtContent>
      {window && (
        <QualityTimeline projectId={projectId} episodeKey={episode_key} />
      )}
      {live &&
        confirmAction &&
        (confirmAction === "deactivate" || eligibleRevision) && (
          <ConfirmDialog
            open
            title={t(
              confirmAction === "activate"
                ? "liveCt.activate"
                : "liveCt.deactivate",
            )}
            confirmText={t(
              confirmAction === "activate"
                ? "liveCt.activate"
                : "liveCt.deactivate",
            )}
            description={t(
              confirmAction === "activate"
                ? live.public_endpoint &&
                  eligibleRevision?.document.cutover.mode === "automatic"
                  ? "liveCt.confirmPublicAutomatic"
                  : "liveCt.confirmActivate"
                : "liveCt.confirmDeactivate",
              { revision: number(eligibleRevision?.revision ?? 0) },
            )}
            tone={confirmAction === "deactivate" ? "danger" : "default"}
            loading={liveBusy}
            onCancel={() => {
              if (!liveBusy) setConfirmAction(null);
            }}
            onConfirm={() => {
              if (!liveBusy) void handleToggleLive(confirmAction);
            }}
          />
        )}
    </>
  );
}

function Budget({ budget }: { budget: LabelBudget }) {
  const { t, number } = useCtFormatters();
  const allocationId = useId();
  const { pools, total, unallocated } = budget;
  const poolRows = [
    { id: "verify", label: t("purpose.verify"), row: pools.verify, color: "bg-chart-1" },
    { id: "train", label: t("purpose.train"), row: pools.train, color: "bg-chart-2" },
    { id: "gate", label: t("purpose.gate"), row: pools.gate, color: "bg-chart-3" },
  ];
  const allocated = pools.verify.quota + pools.train.quota + pools.gate.quota;
  const allRows = [total, ...poolRows.map((item) => item.row)];

  type PoolRow = (typeof poolRows)[number];
  const columns: ColumnDef<PoolRow>[] = [
    {
      id: "pool",
      header: t("budget.pool"),
      enableSorting: false,
      cell: ({ row: { original } }) => {
        const sharePct =
          total.quota > 0
            ? Math.round((100 * original.row.quota) / total.quota)
            : 0;
        return (
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span
              aria-hidden="true"
              className={`size-2.5 shrink-0 rounded-full ${original.color}`}
            />
            <span className="text-style-body-strong text-color-foreground">
              {original.label}
            </span>
            {total.quota > 0 && (
              <span className="text-style-caption text-color-muted-foreground tabular-nums">
                ({number(sharePct)}%)
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "usage",
      header: t("budget.usage"),
      enableSorting: false,
      cell: ({ row: { original } }) => {
        const { row, label, color } = original;
        if (row.quota <= 0) {
          return (
            <span className="text-style-body text-color-muted-foreground">
              {t("budget.none")}
            </span>
          );
        }
        const usedPct = Math.min(100, (100 * row.used) / row.quota);
        const heldPct = Math.min(100 - usedPct, (100 * row.held) / row.quota);
        const committedPct = Math.round(
          (100 * (row.used + row.held)) / row.quota,
        );
        return (
          <div className="flex w-full min-w-44 max-w-140 items-center gap-3">
            <div
              role="meter"
              aria-label={label}
              aria-valuemin={0}
              aria-valuemax={row.quota}
              aria-valuenow={row.used + row.held}
              aria-valuetext={t("ui.usedAndHeld", {
                used: number(row.used),
                held: number(row.held),
                quota: number(row.quota),
              })}
              className="flex h-2 flex-1 overflow-hidden rounded-full bg-muted"
            >
              {usedPct > 0 && (
                <span className={color} style={{ width: `${usedPct}%` }} />
              )}
              {heldPct > 0 && (
                <span
                  className={`${color} opacity-45`}
                  style={{ width: `${heldPct}%` }}
                />
              )}
            </div>
            <span className="w-10 shrink-0 text-right font-mono text-style-caption text-color-muted-foreground tabular-nums">
              {number(committedPct)}%
            </span>
          </div>
        );
      },
    },
    ...(["quota", "used", "held", "available"] as const).map(
      (key): ColumnDef<PoolRow> => ({
        id: key,
        header: t(`budget.${key}`),
        enableSorting: false,
        cell: ({ row: { original } }) => (
          <span className="font-mono text-style-body-strong text-color-foreground tabular-nums">
            {number(original.row[key])}
          </span>
        ),
      }),
    ),
  ];

  return (
    <Card as="section">
      <CardHeader className="border-b border-border pb-4">
        <Title
          title={t("budget.title")}
          description={t("budget.description")}
          action={
            unallocated > 0 ? (
              <p className="text-style-body text-color-muted-foreground">
                {t("budget.unallocated", { value: number(unallocated) })}
              </p>
            ) : undefined
          }
        />
      </CardHeader>
      <CardContent className="flex flex-col gap-page">
      {allRows.some((row) => row.used + row.held > row.quota) && (
        <Callout
          variant="danger"
          title={t("budget.over")}
          description={t("budget.overDescription")}
        />
      )}
      {allRows.some((row) => row.used !== row.ledger_used) && (
        <Callout
          variant="warning"
          title={t("budget.mismatch")}
          description={t("budget.checkLedger")}
        />
      )}
      {total.quota > 0 && allocated <= total.quota && (
        <div className="flex flex-col gap-inline">
          <div
            id={allocationId}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-style-body text-color-foreground"
          >
            <span>{t("budget.allocation")}</span>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {poolRows.map(({ id, label, row, color }) => {
                const sharePct = Math.round((100 * row.quota) / total.quota);
                return (
                  <span key={id} className="inline-flex items-center gap-1.5">
                    <span className={`size-2 rounded-full ${color}`} />
                    <span>{label}</span>
                    <span className="font-mono text-color-muted-foreground tabular-nums">
                      {number(sharePct)}%
                    </span>
                  </span>
                );
              })}
            </div>
          </div>
          <div
            role="img"
            aria-labelledby={allocationId}
            className="flex h-3 overflow-hidden rounded-full bg-muted"
          >
            {poolRows.map(({ id, row, color }) => (
              <span
                key={id}
                className={color}
                style={{ width: `${(100 * row.quota) / total.quota}%` }}
              />
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-group sm:grid-cols-4">
        <CardSummary
          label={t("budget.total")}
          value={number(total.quota)}
        />
        <CardSummary
          label={t("budget.used")}
          value={number(total.used)}
        />
        <CardSummary
          label={t("budget.held")}
          value={number(total.held)}
        />
        <CardSummary
          label={t("budget.available")}
          value={number(total.available)}
        />
      </div>
      <Table
        columns={columns}
        data={poolRows}
        getRowId={(item) => item.id}
        className="[&_th:nth-child(1)]:w-52 [&_td:nth-child(1)]:w-52"
      />
      </CardContent>
    </Card>
  );
}
