import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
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

const filterKeys = ["model", "scenario", "variant", "seed", "policy"] as const;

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

  function resetFilters() {
    const next = new URLSearchParams(params);
    for (const key of filterKeys) next.delete(key);
    setParams(next);
  }

  if (query.isPending) {
    return (
      <PageStack className="min-w-0">
        <PageHeader
          title={t("title")}
          backLink={{ to: routes.experiments, label: t("title") }}
        />
        <Loading className="min-h-64" />
      </PageStack>
    );
  }
  if (query.isError) {
    return (
      <PageStack className="min-w-0">
        <PageHeader
          title={t("title")}
          backLink={{ to: routes.experiments, label: t("title") }}
        />
        <ReportError error={query.error} retry={query.refetch} />
      </PageStack>
    );
  }

  const { benchmark, blocked, cells, paired, filters } = query.data;
  const cellId = params.get("cell");
  if (cellId) {
    const back = new URLSearchParams(params);
    back.delete("cell");
    return (
      <PageStack className="min-w-0 tabular-nums">
        <PageHeader
          title={benchmark.name}
          breadcrumbs={[
            {
              label: t("common:navigation.experiments"),
              to: routes.experiments,
            },
            { label: benchmark.name, to: `?${back}` },
            { label: cellId.slice(0, 8) },
          ]}
          backLink={{ to: `?${back}`, label: t("back") }}
        />
        <Card padding="md">
          <ReportMeta report={benchmark} />
        </Card>
        <CellDetails id={benchmarkId} cellId={cellId} />
      </PageStack>
    );
  }

  const tabs = ["matrix", "policies", "cost", "paired"];
  if (benchmark.schema_version === 2)
    tabs.push("updates", "subgroups", "ablations");
  const tab = tabs.find((value) => value === params.get("tab")) ?? "matrix";
  const metric =
    metrics.find((value) => value === params.get("metric")) ?? "detection_rate";

  const ablationModels = new Set(
    (query.data.ablations ?? []).map((row) => row.model),
  );
  const subgroupModels = new Set(
    cells.filter((cell) => (cell.subgroups?.length ?? 0) > 0).map((c) => c.model),
  );
  const availableModelsForTab = benchmark.models.filter((model) => {
    if (tab === "ablations" && ablationModels.size > 0)
      return ablationModels.has(model);
    if (tab === "subgroups" && subgroupModels.size > 0)
      return subgroupModels.has(model);
    return true;
  });

  const options = {
    model: availableModelsForTab,
    scenario: benchmark.scenarios,
    variant: benchmark.variants,
    seed: [
      ...new Set([...benchmark.seeds_present, ...blocked.map((c) => c.seed)]),
    ]
      .sort()
      .map(String),
    policy: benchmark.policies,
  };

  const models = availableModelsForTab.filter(
    (model) =>
      (!filters.model || filters.model === model) &&
      (cells.some((c) => c.model === model) ||
        blocked.some((c) => c.model === model)),
  );
  const hasActiveFilters = filterKeys.some((key) => Boolean(params.get(key)));

  return (
    <PageStack className="min-w-0 tabular-nums">
      <PageHeader
        title={benchmark.name}
        backLink={{ to: routes.experiments, label: t("title") }}
      />
      <Card as="section" padding="lg" className="flex flex-col gap-section">
        <Title title={t("title")} className="mb-0" />
        <ReportMeta report={benchmark} />
        <Callout
          variant="info"
          description={`${t("oracle")}${!cells.some(measured) ? ` ${t("recovery")}` : ""}`}
        />
      </Card>
      <PageTabs
        bordered
        tabs={tabs.map((key) => ({
          label: t(key),
          isActive: tab === key,
          onClick: () => change("tab", key),
        }))}
      />
      <div className="flex flex-col gap-inline">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
          {Object.entries(options).map(([key, values]) => (
            <Select
              key={key}
              size="md"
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
              size="md"
              label={t("metric")}
              value={metric}
              onChange={(value) => change("metric", value)}
              options={metrics.map((value) => ({
                value,
                label: t("metrics." + value),
              }))}
            />
          )}
        </div>
        {hasActiveFilters && (
          <div>
            <Button size="sm" variant="ghost" onClick={resetFilters}>
              {t("ui.resetFilters")}
            </Button>
          </div>
        )}
      </div>
      {!models.length ? (
        <Placeholder
          title={t("noResults")}
          action={
            hasActiveFilters ? (
              <Button variant="secondary" onClick={resetFilters}>
                {t("ui.resetFilters")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        models.map((model) => {
          const completed = cells.filter((cell) => cell.model === model);
          const unavailable = blocked.filter((cell) => cell.model === model);
          return (
            <section key={model} className="flex flex-col gap-group">
              <Title
                title={t("models." + model, { defaultValue: model })}
                className="mb-0"
              />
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
    </PageStack>
  );
}
