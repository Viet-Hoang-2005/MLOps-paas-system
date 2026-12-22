import type { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";
import {
  useEvidenceWindow,
  useEvidenceWindows,
} from "@/features/ct/hooks/useCtQueries";
import type { EvidenceWindow } from "@/features/ct/types";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { Badge } from "@/shared/components/ui/Badge";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card, CardContent, CardHeader } from "@/shared/components/ui/Card";
import { DecisionEvidence } from "./Quality";
import {
  CtContent,
  CtDetailLink,
  CtHeading,
  CtId,
  CtList,
  CtMetadata,
  CtStatusBadge,
  type CtListRoute,
} from "./CtContent";

function Estimator({ window }: { window: EvidenceWindow }) {
  const { t, percent } = useCtFormatters();
  const { cbpe_error, atc_error } = window.estimator;
  if (cbpe_error == null && atc_error == null) return "—";

  return (
    <div className="whitespace-nowrap">
      <div>{t("windows.cbpe", { value: percent(cbpe_error) })}</div>
      <div>{t("windows.atc", { value: percent(atc_error) })}</div>
    </div>
  );
}

function Drift({ window }: { window: EvidenceWindow }) {
  const { t } = useTranslation("ct");
  const { status, has_drift } = window.drift;
  if (status === "completed" && typeof has_drift === "boolean") {
    return (
      <Badge
        className="whitespace-nowrap"
        variant={has_drift ? "warning" : "success"}
      >
        {t(has_drift ? "windows.driftDetected" : "windows.noDrift")}
      </Badge>
    );
  }
  return status ? <CtStatusBadge status={status} /> : "—";
}

export function EvidenceWindows({
  projectId,
  ...route
}: CtListRoute & { projectId: string }) {
  const { t, date, number } = useCtFormatters();
  const query = useEvidenceWindows(projectId, route.page, route.episode);
  const columns: ColumnDef<EvidenceWindow>[] = [
    {
      id: "ordinal",
      header: t("windows.ordinal"),
      cell: ({ row: { original } }) => (
        <CtDetailLink to={route.detailLink(original.id)}>
          <span className="inline-block min-w-24 text-style-body-strong">
            {t("windows.withPolicy", {
              number: number(original.ordinal),
              policy: number(original.policy_version),
            })}
          </span>
        </CtDetailLink>
      ),
    },
    {
      id: "status",
      header: t("fields.status"),
      cell: ({ row }) => <CtStatusBadge status={row.original.status} />,
    },
    {
      id: "samples",
      header: t("fields.samples"),
      cell: ({ row }) => number(row.original.sample_count),
    },
    {
      id: "range",
      header: t("windows.range"),
      cell: ({ row: { original } }) => (
        <div className="whitespace-nowrap">
          {date(original.starts_at)}
          <br />
          {date(original.ends_at)}
        </div>
      ),
    },
    {
      id: "estimate",
      header: t("windows.estimator"),
      cell: ({ row }) => <Estimator window={row.original} />,
    },
    {
      id: "drift",
      header: t("windows.drift"),
      cell: ({ row }) => <Drift window={row.original} />,
    },
    {
      id: "sealed",
      header: t("windows.sealed"),
      cell: ({ row }) => date(row.original.sealed_at),
    },
  ];
  return (
    <CtList
      {...route}
      query={query}
      columns={columns}
      emptyTitle={t("windows.emptyTitle")}
      emptyDescription={t("windows.emptyDescription")}
    />
  );
}

export function EvidenceWindowDetail({
  projectId,
  id,
}: {
  projectId: string;
  id: string;
}) {
  const { t, date, number } = useCtFormatters();
  const query = useEvidenceWindow(projectId, id);
  return (
    <CtContent query={query}>
      {(window) => (
        <>
          <Card>
            <CardHeader className="border-b border-border pb-4">
              <CtHeading
                title={t("windows.withPolicy", {
                  number: number(window.ordinal),
                  policy: number(window.policy_version),
                })}
                status={window.status}
              />
            </CardHeader>
            <CardContent className="flex flex-col gap-section">
              <CtMetadata
                fields={[
                  [t("windows.starts"), date(window.starts_at)],
                  [t("windows.ends"), date(window.ends_at)],
                  [t("windows.sealed"), date(window.sealed_at)],
                  [t("fields.samples"), number(window.sample_count)],
                  [t("windows.late"), number(window.late_count)],
                  [t("windows.estimator"), <Estimator window={window} />],
                  [t("windows.drift"), <Drift window={window} />],
                  [t("windows.driftScore"), number(window.drift.drift_score)],
                  [
                    t("fields.champion"),
                    <CtId value={window.champion_id} copyable />,
                  ],
                  [
                    t("fields.checksum"),
                    <CtId value={window.checksum} copyable />,
                  ],
                ]}
              />
              {window.reason && (
                <Callout
                  variant="warning"
                  descriptionClassName="wrap-anywhere"
                  description={t(`reasons.${window.reason}`, {
                    defaultValue: window.reason,
                  })}
                />
              )}
            </CardContent>
          </Card>
          <DecisionEvidence decisions={window.decisions} />
        </>
      )}
    </CtContent>
  );
}
