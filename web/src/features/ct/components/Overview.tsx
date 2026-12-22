import { useId } from "react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { useLabelBudgets } from "@/features/ct/hooks/useCtQueries";
import type { CtOverview, LabelBudget } from "@/features/ct/types";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Card } from "@/shared/components/ui/Card";
import { Divider } from "@/shared/components/ui/Divider";
import { Select } from "@/shared/components/ui/Select";
import { QualityTimeline } from "./Quality";
import {
  CtContent,
  CtDetailLink,
  CtHeading,
  CtMetadata,
  CtStatusBadge,
} from "./CtContent";

export function Overview({
  projectId,
  data,
  selectEpisode,
}: {
  projectId: string;
  data: Extract<CtOverview, { configured: true }>;
  selectEpisode: (episode: string) => void;
}) {
  const { t, date, number } = useCtFormatters();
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
      <Card as="section" padding="md" className="flex flex-col gap-page">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 wrap-anywhere">
            <p className="text-style-caption text-color-muted-foreground">
              {t("overview.project")}
            </p>
            <CtHeading title={data.project_name} />
          </div>
          <Select
            label={t("overview.episode")}
            wrapperClassName="w-full min-w-0 sm:w-72"
            size="md"
            value={episode_key}
            onChange={selectEpisode}
            options={data.episode_keys.map((value) => ({
              value,
              label: value,
            }))}
          />
        </div>
        <CtMetadata
          fields={[
            [
              t("fields.champion"),
              <span title={data.champion_id ?? undefined}>
                {data.champion_version ?? data.champion_id ?? "—"}
              </span>,
            ],
            [t("overview.mode"), data.mode ? t(`overview.${data.mode}`) : "—"],
            [
              t("overview.policy"),
              <span title={data.policy_checksum ?? undefined}>
                {number(data.policy_version)}
              </span>,
            ],
            [t("overview.deadline"), date(data.deadline_at)],
            [t("overview.updated"), date(data.updated_at)],
          ]}
        />
        <Divider />
        <div className="flex flex-wrap gap-x-6 gap-y-3 text-style-body text-color-muted-foreground">
          {window ? (
            <div className="flex flex-wrap items-center gap-2">
              <CtDetailLink to={detail("windows", window.id)}>
                {t("overview.window", { number: number(window.ordinal) })}
              </CtDetailLink>
              <CtStatusBadge status={window.status} />
            </div>
          ) : (
            <span>{t("windows.emptyTitle")}</span>
          )}
          {request && (
            <div className="flex flex-wrap items-center gap-2">
              <CtDetailLink to={detail("labels", request.id)}>
                {t("labels.request")} · {t(`purpose.${request.purpose}`)}
              </CtDetailLink>
              <CtStatusBadge status={request.status} />
            </div>
          )}
          {run && (
            <div className="flex flex-wrap items-center gap-2">
              <CtDetailLink to={detail("runs", run.id)}>
                {t("runs.run")}
              </CtDetailLink>
              <CtStatusBadge status={run.state} />
            </div>
          )}
        </div>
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
  const allocation = [
    [t("purpose.verify"), pools.verify, "bg-chart-1"],
    [t("purpose.train"), pools.train, "bg-chart-2"],
    [t("purpose.gate"), pools.gate, "bg-chart-3"],
  ] as const;
  const rows = [
    [t("budget.total"), total, "bg-primary"],
    ...allocation,
  ] as const;
  const allocated = pools.verify.quota + pools.train.quota + pools.gate.quota;

  return (
    <Card as="section" padding="md" className="flex flex-col gap-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CtHeading title={t("budget.title")} />
        {unallocated > 0 && (
          <p className="text-style-body text-color-muted-foreground">
            {t("budget.unallocated", { value: number(unallocated) })}
          </p>
        )}
      </div>
      {rows.some(([, row]) => row.used + row.held > row.quota) && (
        <Callout
          variant="danger"
          title={t("budget.over")}
          description={t("budget.overDescription")}
        />
      )}
      {rows.some(([, row]) => row.used !== row.ledger_used) && (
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
            className="flex flex-wrap items-center gap-x-4 gap-y-1 text-style-caption text-color-muted-foreground"
          >
            <span>{t("budget.allocation")}</span>
            {allocation.map(([label, row, color]) => (
              <span key={label} className="inline-flex items-center gap-1">
                <span className={`size-2 rounded-full ${color}`} />
                {label} {number(row.quota)}
              </span>
            ))}
          </div>
          <div
            role="img"
            aria-labelledby={allocationId}
            className="flex h-3 overflow-hidden rounded-full bg-muted"
          >
            {allocation.map(([label, row, color]) => (
              <span
                key={label}
                className={color}
                style={{ width: `${(100 * row.quota) / total.quota}%` }}
              />
            ))}
          </div>
        </div>
      )}
      <div className="@container divide-y divide-border">
        {rows.map(([label, row, color]) => {
          const usedPct =
            row.quota > 0 ? Math.min(100, (100 * row.used) / row.quota) : 0;
          const heldPct =
            row.quota > 0
              ? Math.min(100 - usedPct, (100 * row.held) / row.quota)
              : 0;
          const committedPct =
            row.quota > 0
              ? Math.round((100 * (row.used + row.held)) / row.quota)
              : 0;
          return (
            <div
              key={label}
              className="grid items-center gap-3 py-4 first:pt-0 last:pb-0 @2xl:grid-cols-2 @2xl:gap-8"
            >
              {row.quota > 0 ? (
                <div className="flex flex-col gap-tight">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-style-body-strong text-color-foreground">
                    <span>{label}</span>
                    <span className="text-style-caption text-color-muted-foreground">
                      {number(committedPct)}%
                    </span>
                  </div>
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
                    className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
                  >
                    {usedPct > 0 && (
                      <span
                        className={color}
                        style={{ width: `${usedPct}%` }}
                      />
                    )}
                    {heldPct > 0 && (
                      <span
                        className={`${color} opacity-45`}
                        style={{ width: `${heldPct}%` }}
                      />
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap justify-between gap-2 text-style-body-strong text-color-foreground">
                  {label}
                  <span className="text-style-body text-color-muted-foreground">
                    {t("budget.none")}
                  </span>
                </div>
              )}
              <dl className="grid grid-cols-2 gap-2 text-right sm:grid-cols-4">
                {(["quota", "used", "held", "available"] as const).map((key) => (
                  <div key={key} className="min-w-0 wrap-anywhere">
                    <dt className="text-style-caption text-color-muted-foreground">
                      {t(`budget.${key}`)}
                    </dt>
                    <dd className="text-style-body-strong text-color-foreground">
                      {number(row[key])}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
