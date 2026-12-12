import type { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";
import {
  useEvidenceWindow,
  useEvidenceWindows,
} from "@/features/ct/hooks/useCtQueries";
import type {
  EvidenceWindow,
  LabelPurpose,
  WindowDecision,
} from "@/features/ct/types";
import { Badge } from "@/shared/components/Badge";
import { Callout } from "@/shared/components/Callout";
import { Card, CardContent } from "@/shared/components/Card";
import { PageBody } from "@/shared/components/PageBody";
import { Table } from "@/shared/components/Table";
import { formatDateTime, formatNumber } from "@/shared/i18n/formatters";
import {
  CtContent,
  CtDetailLink,
  CtId,
  CtList,
  CtMetadata,
  CtStatusBadge,
  type CtListRoute,
} from "./CtContent";

const purposes: LabelPurpose[] = ["verify", "train", "gate"];

function Estimator({ window }: { window: EvidenceWindow }) {
  const { t, i18n } = useTranslation("ct");
  const { cbpe_error, atc_error } = window.estimator;
  if (cbpe_error == null && atc_error == null) return "—";
  const percent = (value: number | undefined) =>
    value == null
      ? "—"
      : formatNumber(value, i18n.language, {
          style: "percent",
          maximumFractionDigits: 2,
        });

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
        className="text-color-foreground"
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
  const { t, i18n } = useTranslation("ct");
  const query = useEvidenceWindows(projectId, route.page);
  const date = (value: string) => formatDateTime(value, i18n.language);
  const columns: ColumnDef<EvidenceWindow>[] = [
    {
      id: "ordinal",
      header: t("windows.ordinal"),
      cell: ({ row: { original } }) => (
        <CtDetailLink to={route.detailLink(original.id)}>
          {t("windows.withPolicy", {
            number: formatNumber(original.ordinal, i18n.language),
            policy: formatNumber(original.policy_version, i18n.language),
          })}
        </CtDetailLink>
      ),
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
      id: "status",
      header: t("fields.status"),
      cell: ({ row }) => <CtStatusBadge status={row.original.status} />,
    },
    {
      id: "samples",
      header: t("windows.samples"),
      cell: ({ row }) => formatNumber(row.original.sample_count, i18n.language),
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
      cell: ({ row }) =>
        row.original.sealed_at ? date(row.original.sealed_at) : "—",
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
  const { t, i18n } = useTranslation("ct");
  const query = useEvidenceWindow(projectId, id);
  const date = (value: string | null) =>
    value ? formatDateTime(value, i18n.language) : "—";
  const number = (value: number) => formatNumber(value, i18n.language);
  const columns: ColumnDef<WindowDecision>[] = [
    {
      id: "action",
      header: t("windows.decision"),
      cell: ({ row }) => <CtStatusBadge status={row.original.action} />,
    },
    {
      id: "reason",
      header: t("fields.reason"),
      cell: ({ row }) => {
        const { reason } = row.original;
        // i18next treats the API's round suffixes as plural categories.
        if (reason === "round_one") return t("reasons.firstRound");
        if (reason === "round_two") return t("reasons.secondRound");
        return t(`reasons.${reason}`, { defaultValue: reason });
      },
    },
    ...purposes.map((purpose): ColumnDef<WindowDecision> => ({
      id: purpose,
      header: t(`purpose.${purpose}`),
      cell: ({ row }) => number(row.original.labels[purpose]),
    })),
    {
      id: "decided",
      header: t("windows.decided"),
      cell: ({ row }) => date(row.original.decided_at),
    },
  ];
  return (
    <CtContent query={query}>
      {(window) => (
        <>
          <PageBody
            title={t("windows.number", { number: number(window.ordinal) })}
          >
            <div className="space-y-4 p-5">
              <CtMetadata
                fields={[
                  [
                    t("fields.status"),
                    <CtStatusBadge status={window.status} />,
                  ],
                  [t("windows.starts"), date(window.starts_at)],
                  [t("windows.ends"), date(window.ends_at)],
                  [t("windows.sealed"), date(window.sealed_at)],
                  [t("windows.samples"), number(window.sample_count)],
                  [t("windows.late"), number(window.late_count)],
                  [t("windows.policy"), number(window.policy_version)],
                  [t("fields.champion"), <CtId value={window.champion_id} />],
                  [t("fields.checksum"), <CtId value={window.checksum} />],
                  [t("windows.estimator"), <Estimator window={window} />],
                  [t("windows.drift"), <Drift window={window} />],
                  [
                    t("windows.driftScore"),
                    window.drift.drift_score == null
                      ? "—"
                      : formatNumber(window.drift.drift_score, i18n.language, {
                          maximumFractionDigits: 6,
                        }),
                  ],
                ]}
              />
              {window.reason && (
                <Callout
                  variant="warning"
                  title={t("fields.reason")}
                  description={t(`reasons.${window.reason}`, {
                    defaultValue: window.reason,
                  })}
                />
              )}
            </div>
          </PageBody>
          <Card>
            <CardContent className="space-y-3">
              <h2 className="text-style-heading">{t("windows.decisions")}</h2>
              <Table
                data={window.decisions}
                getRowId={(row) => row.id}
                columns={columns}
                emptyMessage={t("windows.noDecisions")}
              />
            </CardContent>
          </Card>
        </>
      )}
    </CtContent>
  );
}
