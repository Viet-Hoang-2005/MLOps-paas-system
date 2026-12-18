import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Table } from "@/shared/components/data-display/Table";
import { Button } from "@/shared/components/ui/Button";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { ReportError } from "@/features/experiments/components/ReportMeta";
import { Outcome } from "@/features/experiments/components/ResilienceEvidence";
import { ResilienceOperatorPanel } from "@/features/experiments/components/ResilienceOperatorPanel";
import {
  useEvidenceFormat,
  useResilience,
} from "@/features/experiments/hooks/useResilience";
import type { ResilienceRun } from "@/features/experiments/types";

function Filters({ runs }: { runs: ResilienceRun[] }) {
  const { t } = useTranslation("experiments");
  const [params, setParams] = useSearchParams();
  const [scenario, setScenario] = useState(params.get("scenario") ?? "");
  const [outcome, setOutcome] = useState(params.get("outcome") ?? "");
  const all = { label: t("all"), value: "" };
  return (
    <form
      className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      onSubmit={(event) => {
        event.preventDefault();
        const next = new URLSearchParams();
        if (scenario) next.set("scenario", scenario);
        if (outcome) next.set("outcome", outcome);
        new FormData(event.currentTarget).forEach((value, key) => {
          const text = String(value).trim();
          if (text)
            next.set(
              key,
              key === "from" || key === "to"
                ? new Date(text + "Z").toISOString()
                : text,
            );
        });
        setParams(next);
      }}
    >
      <Select
        label={t("resilience.group")}
        className="h-10"
        value={scenario}
        onChange={setScenario}
        options={[
          all,
          ...["1", "2", "3", "4", "5"].map((value) => ({
            value,
            label: value,
          })),
        ]}
      />
      {(["variant", "project_id"] as const).map((key) => (
        <div key={key} className="min-w-0">
          <Input
            label={key === "variant" ? t("variant") : t("resilience.project")}
            name={key}
            list={key}
            defaultValue={params.get(key) ?? ""}
            placeholder={t("all")}
            className="h-10 focus:ring-2 focus:ring-ring"
          />
          <datalist id={key}>
            {[...new Set(runs.map((run) => run[key]))].map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
        </div>
      ))}
      <Select
        label={t("resilience.outcome")}
        className="h-10"
        value={outcome}
        onChange={setOutcome}
        options={[
          all,
          ...["passed", "failed", "timeout"].map((value) => ({
            value,
            label: t("resilience." + value),
          })),
        ]}
      />
      {["from", "to"].map((key) => (
        <Input
          key={key}
          type="datetime-local"
          step="any"
          name={key}
          label={t("resilience." + key)}
          defaultValue={params.get(key)?.replace(/Z$/, "")}
          className="h-10 min-w-0 focus:ring-2 focus:ring-ring"
        />
      ))}
      <div className="flex items-end gap-2 sm:col-span-2">
        <Button type="submit">{t("resilience.apply")}</Button>
        <Button
          variant="ghost"
          onClick={() => {
            setScenario("");
            setOutcome("");
            setParams({});
          }}
          type="reset"
        >
          {t("resilience.reset")}
        </Button>
      </div>
    </form>
  );
}

export default function ResiliencePage() {
  const { t } = useTranslation("experiments");
  const { search } = useLocation();
  const [params] = useSearchParams();
  const query = useResilience(params);
  const { seconds, utc } = useEvidenceFormat();
  const { runs, aggregates } = query.data ?? { runs: [], aggregates: [] };
  return (
    <div className="min-w-0 space-y-5 tabular-nums">
      <PageHeader
        title={t("resilience.title")}
        backLink={{
          to: routes.experiments,
          label: t("common:navigation.experiments"),
        }}
      />
      <ResilienceOperatorPanel enabled={query.isSuccess} />
      <Filters key={search} runs={runs} />
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ReportError
          title={t("resilience.error")}
          error={query.error}
          retry={query.refetch}
        />
      ) : !runs.length ? (
        <Placeholder title={t("resilience.empty")} />
      ) : (
        <>
          {aggregates.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-style-section-title">
                {t("resilience.summary")}
              </h2>
              <p className="text-style-caption text-color-muted-foreground">
                {t("resilience.uncertainty")}
              </p>
              <Table
                data={aggregates}
                columns={[
                  {
                    header: t("variant"),
                    cell: ({ row: { original: r } }) => (
                      <span className="whitespace-nowrap">
                        {r.scenario} · {r.variant}
                      </span>
                    ),
                  },
                  {
                    header: t("resilience.median"),
                    cell: ({ row }) => seconds(row.original.median_seconds),
                  },
                  {
                    header: t("resilience.p95"),
                    cell: ({ row }) => seconds(row.original.p95_seconds),
                  },
                  { header: t("resilience.n"), accessorKey: "n" },
                  {
                    header: t("resilience.valid"),
                    accessorKey: "valid_samples",
                  },
                  { header: t("resilience.timeouts"), accessorKey: "timeouts" },
                  { header: t("resilience.failures"), accessorKey: "failures" },
                  {
                    header: t("resilience.violations"),
                    accessorKey: "invariant_violations",
                  },
                ]}
              />
            </section>
          )}
          <section className="space-y-2">
            <h2 className="text-style-section-title">
              {t("resilience.runs", { count: runs.length })}
            </h2>
            <Table
              data={runs}
              pageSize={10}
              columns={[
                {
                  header: t("variant"),
                  cell: ({ row: { original: r } }) => (
                    <Link
                      to={routes.resilienceRun(r.id) + search}
                      className="whitespace-nowrap text-color-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {r.scenario} · {r.variant}
                      <span className="block text-style-code-sm">
                        {r.id.slice(0, 8)}
                      </span>
                    </Link>
                  ),
                },
                {
                  header: t("resilience.outcome"),
                  cell: ({ row }) => <Outcome run={row.original} />,
                },
                {
                  header: t("resilience.recovery_seconds"),
                  cell: ({ row }) => seconds(row.original.recovery_seconds),
                },
                {
                  header: t("resilience.injected"),
                  cell: ({ row }) =>
                    row.original.injected_at
                      ? utc(row.original.injected_at)
                      : t("resilience.na"),
                },
                {
                  header: t("resilience.project"),
                  cell: ({ row }) => (
                    <code className="text-style-code-sm">
                      {row.original.project_id}
                    </code>
                  ),
                },
              ]}
            />
          </section>
        </>
      )}
    </div>
  );
}
