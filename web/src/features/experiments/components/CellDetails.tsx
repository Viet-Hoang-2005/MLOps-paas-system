import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { Loading } from "@/shared/components/feedback/Loading";
import { Table } from "@/shared/components/data-display/Table";
import {
  measured,
  numberText,
  policyName,
} from "@/features/experiments/metrics";
import { useCell } from "@/features/experiments/hooks/useBenchmarks";
import { CandidateDetail } from "./BenchmarkEvidence";
import { ReportError } from "./ReportMeta";

export function CellDetails({ id, cellId }: { id: string; cellId: string }) {
  const { t, i18n } = useTranslation("experiments");
  const query = useCell(id, cellId);
  if (query.isPending) return <Loading />;
  if (query.isError)
    return <ReportError error={query.error} retry={query.refetch} />;
  const { cell, timeline, ct_run_url } = query.data;
  const run = ct_run_url?.match(
    /^\/api\/projects\/([\w-]+)\/ct\/maintenance-runs\/([\w-]+)\/$/,
  );
  const format = (value: number | null) =>
    numberText(value, i18n.language, t("undefined"));
  const candidate = measured(cell);
  const fields = {
    episode: cell.episode,
    seed: cell.seed,
    policy: policyName(cell.policy, cell.ablation),
    manifest: cell.manifest_sha256,
    design: cell.design_sha256,
  };
  return (
    <>
      <dl className="grid gap-x-6 gap-y-2 text-style-body sm:grid-cols-[auto_1fr]">
        {Object.entries(fields).map(([key, value]) => (
          <div className="contents" key={key}>
            <dt className="text-color-muted-foreground">{t(key)}</dt>
            <dd className="break-all text-style-code-sm">{value}</dd>
          </div>
        ))}
        {candidate && (
          <>
            <dt className="text-color-muted-foreground">
              {t("evidence.candidate")}
            </dt>
            <dd className="break-all text-style-code-sm">
              {candidate.version}
            </dd>
          </>
        )}
      </dl>
      {run && (
        <Link
          className="block text-color-primary underline focus-visible:ring-2 focus-visible:ring-ring"
          to={routes.projectCt(run[1]) + "?tab=runs&id=" + run[2]}
        >
          {t("run")}
        </Link>
      )}
      {candidate && <CandidateDetail cell={cell} />}
      <h2 className="text-style-section-title">{t("timeline")}</h2>
      <p className="text-style-body text-color-muted-foreground">
        {(["cbpe", "atc"] as const).map((key) => (
          <span key={key} className="mr-5">
            {t("metrics." + key + "_mae")} {format(cell[`${key}_mae`])}{" "}
            {t("sampleSize", {
              n: timeline.filter(
                (row) => row[key] !== null && row.error !== null,
              ).length,
            })}
          </span>
        ))}
        {!candidate && t("recovery")}
      </p>
      <Table
        data={timeline}
        columns={[
          { header: t("ordinal"), accessorKey: "ordinal" },
          ...(candidate?.future.length
            ? [
                {
                  header: t("evidence.updatedError"),
                  accessorFn: (row: (typeof timeline)[number]) =>
                    format(
                      candidate.future.find((w) => w.ordinal === row.ordinal)
                        ?.error ?? null,
                    ),
                  enableSorting: false,
                },
              ]
            : []),
          { header: t("rows"), accessorKey: "rows" },
          { header: t("positives"), accessorKey: "positives" },
          { header: t("stressed_rows"), accessorKey: "stressed_rows" },
          {
            header: t("harm"),
            cell: ({ row }) => t(row.original.harm ? "yes" : "no"),
          },
          ...(["error", "cbpe", "atc", "primary", "brier"] as const).map(
            (key) => ({
              header: t(key === "primary" ? "metrics.primary" : key),
              accessorFn: (row: (typeof timeline)[number]) => format(row[key]),
              enableSorting: false,
            }),
          ),
        ]}
      />
    </>
  );
}
