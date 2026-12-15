import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Select } from "@/shared/components/ui/Select";
import {
  ReportError,
  ReportMeta,
} from "@/features/experiments/components/ReportMeta";
import { Matrix } from "@/features/experiments/components/Matrix";
import { CellDetails } from "@/features/experiments/components/CellDetails";
import { Comparisons } from "@/features/experiments/components/Comparisons";
import { PolicyTable } from "@/features/experiments/components/PolicyTable";
import { useResults } from "@/features/experiments/hooks/useBenchmarks";
import { metrics } from "@/features/experiments/types";

import { measured } from "@/features/experiments/metrics";
import {
  Updates,
  GroupTable,
  AblationTable,
} from "@/features/experiments/components/BenchmarkEvidence";

export default function BenchmarkPage() {
  const { t } = useTranslation("experiments");
  const { benchmarkId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const query = useResults(benchmarkId, params);
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }
  if (query.isPending) return <Loading />;
  if (query.isError)
    return <ReportError error={query.error} retry={query.refetch} />;
  const { benchmark, blocked, cells, paired, filters } = query.data;
  const cellId = params.get("cell");
  if (cellId) {
    const back = new URLSearchParams(params);
    back.delete("cell");
    return (
      <div className="space-y-5 tabular-nums">
        <PageHeader
          title={benchmark.name}
          backLink={{ to: `?${back}`, label: t("back") }}
        />
        <ReportMeta report={benchmark} />
        <CellDetails id={benchmarkId} cellId={cellId} />
      </div>
    );
  }
  const tabs = ["matrix", "policies", "cost", "paired"];
  if (benchmark.schema_version === 2)
    tabs.push("updates", "subgroups", "ablations");
  const tab = tabs.find((value) => value === params.get("tab")) ?? "matrix";
  const metric =
    metrics.find((value) => value === params.get("metric")) ?? "detection_rate";
  const options = {
    model: benchmark.models,
    scenario: benchmark.scenarios,
    variant: benchmark.variants,
    seed: [
      ...new Set([...benchmark.seeds_present, ...blocked.map((c) => c.seed)]),
    ]
      .sort()
      .map(String),
    policy: benchmark.policies,
  };
  const models = benchmark.models.filter(
    (model) =>
      (!filters.model || filters.model === model) &&
      (tab !== "ablations" || model === "baf-mlp") &&
      (tab !== "subgroups" || model === "diabetes-logreg") &&
      (cells.some((c) => c.model === model) ||
        blocked.some((c) => c.model === model)),
  );
  return (
    <div className="min-w-0 space-y-5 tabular-nums">
      <PageHeader
        title={benchmark.name}
        backLink={{ to: routes.experiments, label: t("title") }}
      />
      <ReportMeta report={benchmark} />
      <p className="text-style-body text-color-muted-foreground">
        {t("oracle")} {!cells.some(measured) && t("recovery")}
      </p>
      <PageTabs
        bordered
        tabClassName="max-sm:px-1"
        tabs={tabs.map((key) => ({
          label: t(key),
          isActive: tab === key,
          onClick: () => change("tab", key),
        }))}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Object.entries(options).map(([key, values]) => (
          <Select
            key={key}
            className="h-10 px-3"
            label={t(key)}
            value={params.get(key) ?? ""}
            placeholder={params.get(key) ?? t("all")}
            onChange={(value) => change(key, value)}
            options={[
              { label: t("all"), value: "" },
              ...values.map((value) => ({ value, label: value })),
            ]}
          />
        ))}
        {(tab === "matrix" || tab === "paired" || tab === "ablations") && (
          <Select
            label={t("metric")}
            className="h-10 px-3"
            value={metric}
            onChange={(value) => change("metric", value)}
            options={metrics.map((value) => ({
              value,
              label: t("metrics." + value),
            }))}
          />
        )}
      </div>
      {tab === "matrix" && (
        <p className="text-style-body text-color-muted-foreground">
          {t("matrixHint")}
        </p>
      )}
      {!models.length ? (
        <Placeholder title={t("noResults")} />
      ) : (
        models.map((model) => {
          const completed = cells.filter((cell) => cell.model === model);
          const unavailable = blocked.filter((cell) => cell.model === model);
          return (
            <section key={model} className="space-y-3">
              <h2 className="text-style-section-title">
                {t("models." + model, { defaultValue: model })}
              </h2>
              {tab === "updates" ? (
                <Updates
                  cells={completed}
                  rates={(query.data.gate_rates ?? []).filter(
                    (r) => r.model === model,
                  )}
                />
              ) : tab === "subgroups" ? (
                <GroupTable cells={completed} />
              ) : tab === "ablations" ? (
                <AblationTable
                  rows={(query.data.ablations ?? []).filter(
                    (r) => r.model === model && r.metric === metric,
                  )}
                />
              ) : tab === "matrix" ? (
                <Matrix
                  cells={completed}
                  blocked={unavailable}
                  filters={filters}
                  metric={metric}
                />
              ) : tab === "paired" ? (
                <Comparisons
                  pairs={paired.filter((pair) => pair.model === model)}
                  metric={metric}
                />
              ) : (
                <PolicyTable cells={completed} cost={tab === "cost"} />
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
