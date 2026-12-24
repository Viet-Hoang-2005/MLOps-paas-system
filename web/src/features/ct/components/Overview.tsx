import type { ColumnDef } from "@tanstack/react-table";
import { useId } from "react";
import { useNavigate } from "react-router-dom";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { useLabelBudgets } from "@/features/ct/hooks/useCtQueries";
import type { CtOverview, LabelBudget } from "@/features/ct/types";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import {
  Card,
  CardContent,
  CardHeader,
  CardSummary,
} from "@/shared/components/ui/Card";
import { CopyButton } from "@/shared/components/ui/CopyButton";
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
}: {
  projectId: string;
  data: Extract<CtOverview, { configured: true }>;
}) {
  const { t, date, number } = useCtFormatters();
  const navigate = useNavigate();
  const {
    episode_key,
    latest_window: window,
    latest_request: request,
    latest_run: run,
  } = data;
  const budgets = useLabelBudgets(projectId, episode_key, data.episode_active);
  const detail = (tab: string, id: string) =>
    `?${new URLSearchParams({ tab, id, episode_key, from: "overview" })}`;

  return (
    <>
      <Card as="section">
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={
              <span className="flex flex-wrap items-center gap-inline">
                <span className="min-w-0 wrap-anywhere">
                  {data.project_name}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-surface border border-border bg-muted px-2.5 py-0.5 text-style-caption font-normal text-color-muted-foreground">
                  <code
                    title={projectId}
                    className="font-mono text-style-code-sm text-color-foreground"
                  >
                    {projectId.slice(0, 8)}
                  </code>
                  <CopyButton value={projectId} className="h-5 w-5 shrink-0" />
                </span>
              </span>
            }
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-page">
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
