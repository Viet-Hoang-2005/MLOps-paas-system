import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { Table } from "@/shared/components/data-display/Table";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Title } from "@/shared/components/layout/Title";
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

function parseUtcIso(text: string): string | null {
  const parsed = new Date(text.endsWith("Z") ? text : `${text}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function Filters() {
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
          if (!text) return;
          if (key === "from" || key === "to") {
            const iso = parseUtcIso(text);
            if (iso) next.set(key, iso);
          } else {
            next.set(key, text);
          }
        });
        setParams(next);
      }}
    >
      <Select
        size="md"
        label={t("resilience.group")}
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
        <Input
          key={key}
          controlSize="md"
          label={key === "variant" ? t("variant") : t("resilience.project")}
          name={key}
          defaultValue={params.get(key) ?? ""}
          placeholder={t("all")}
        />
      ))}
      <Select
        size="md"
        label={t("resilience.outcome")}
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
      {(["from", "to"] as const).map((key) => (
        <Input
          key={key}
          controlSize="md"
          type="datetime-local"
          step="any"
          name={key}
          label={t("resilience." + key)}
          defaultValue={params.get(key)?.replace(/Z$/, "")}
          className="min-w-0"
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
    <PageStack className="min-w-0 tabular-nums">
      <PageHeader
        title={t("resilience.title")}
        breadcrumbs={[
          {
            label: t("common:navigation.experiments"),
            to: routes.experiments,
          },
          { label: t("resilience.title") },
        ]}
        backLink={{
          to: routes.experiments,
          label: t("common:navigation.experiments"),
        }}
      />
      <ResilienceOperatorPanel enabled={query.isSuccess} />
      <Filters key={search} />
      {query.isPending ? (
        <Loading className="min-h-64" />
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
            <section className="flex flex-col gap-group">
              <Title
                title={t("resilience.summary")}
                description={t("resilience.uncertainty")}
                className="mb-0"
              />
              <Table
                data={aggregates}
                pageSize={aggregates.length > 15 ? 15 : undefined}
                columns={[
                  {
                    id: "variant",
                    header: t("variant"),
                    accessorFn: (r) => `${r.scenario} · ${r.variant}`,
                    cell: ({ row: { original: r } }) => (
                      <span className="whitespace-nowrap">
                        {r.scenario} · {r.variant}
                      </span>
                    ),
                  },
                  {
                    id: "median_seconds",
                    header: t("resilience.median"),
                    accessorFn: (r) => r.median_seconds ?? -1,
                    cell: ({ row }) => seconds(row.original.median_seconds),
                  },
                  {
                    id: "p95_seconds",
                    header: t("resilience.p95"),
                    accessorFn: (r) => r.p95_seconds ?? -1,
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
          <section className="flex flex-col gap-group">
            <Title
              title={t("resilience.runs", { count: runs.length })}
              className="mb-0"
            />
            <Table
              data={runs}
              pageSize={10}
              columns={[
                {
                  id: "variant",
                  header: t("variant"),
                  accessorFn: (r) => `${r.scenario} · ${r.variant}`,
                  cell: ({ row: { original: r } }) => (
                    <Link
                      to={routes.resilienceRun(r.id) + search}
                      className="inline-block rounded-compact whitespace-nowrap text-color-primary underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span>
                        {r.scenario} · {r.variant}
                      </span>
                      <code className="block font-mono text-style-code-sm text-color-muted-foreground">
                        {r.id.slice(0, 8)}
                      </code>
                    </Link>
                  ),
                },
                {
                  id: "outcome",
                  header: t("resilience.outcome"),
                  accessorKey: "outcome",
                  cell: ({ row }) => <Outcome run={row.original} />,
                },
                {
                  id: "recovery_seconds",
                  header: t("resilience.recovery_seconds"),
                  accessorFn: (r) => r.recovery_seconds ?? -1,
                  cell: ({ row }) => seconds(row.original.recovery_seconds),
                },
                {
                  id: "injected_at",
                  header: t("resilience.injected"),
                  accessorKey: "injected_at",
                  cell: ({ row }) =>
                    row.original.injected_at
                      ? utc(row.original.injected_at)
                      : t("resilience.na"),
                },
                {
                  id: "project_id",
                  header: t("resilience.project"),
                  accessorKey: "project_id",
                  cell: ({ row }) => (
                    <code className="font-mono text-style-code-sm">
                      {row.original.project_id}
                    </code>
                  ),
                },
              ]}
            />
          </section>
        </>
      )}
    </PageStack>
  );
}
