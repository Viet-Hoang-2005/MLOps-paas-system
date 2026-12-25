import { useMemo } from "react";
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { routes } from "@/app/router/paths";
import { deploymentDetailOptions } from "@/features/deployments/queryOptions";
import { runDeploymentPath } from "@/features/deployments/navigation";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { ReportError } from "@/features/experiments/components/ReportMeta";
import {
  useEvidenceFormat,
  useResilienceRun,
} from "@/features/experiments/hooks/useResilience";
import type { ResilienceDetail } from "@/features/experiments/types";
import { Chart } from "@/shared/components/data-display/Chart";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import {
  ProgressLine,
  type ProgressLineStep,
} from "@/shared/components/feedback/ProgressLine";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import {
  Card,
  CardContent,
  CardHeader,
  CardSummary,
} from "@/shared/components/ui/Card";
import { CopyButton } from "@/shared/components/ui/CopyButton";

const grafanaBase =
  import.meta.env.VITE_GRAFANA_URL ||
  "https://grafana.mlops-nids-nt114.id.vn/d/ct-resilience/ct-resilience";

const stampStages = [
  { key: "injected_at", icon: Zap },
  { key: "detected_at", icon: Activity },
  { key: "restored_at", icon: RotateCcw },
  { key: "recovered_at", icon: CheckCircle2 },
] as const;

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <Card as="section" padding="md" gap="group" className="min-w-0">
      <Title title={title} description={description} />
      {children}
    </Card>
  );
}

function DeploymentId({ id, project }: { id: string; project: string }) {
  const build = useQuery({ ...deploymentDetailOptions(id), retry: false });
  return build.data ? (
    <Button asChild variant="link" size="inline">
      <Link
        className="font-mono text-style-code-sm"
        to={runDeploymentPath(project, build.data.build_id, id)}
      >
        {id}
      </Link>
    </Button>
  ) : (
    <code className="font-mono text-style-code-sm">{id}</code>
  );
}

function BusinessIds({ run }: { run: ResilienceDetail }) {
  const { t } = useTranslation("experiments");
  const entries = Object.entries(run.business_ids);
  if (!entries.length) return null;
  return (
    <Section title={t("resilience.ids")}>
      <div className="grid gap-3 sm:grid-cols-2">
        {entries.map(([key, id]) => {
          const to = {
            maintenance_run_id: `${routes.projectCt(run.project_id)}?tab=runs&id=${encodeURIComponent(id)}`,
            version_id: `${routes.projects}/${encodeURIComponent(run.project_id)}/versions?versionId=${encodeURIComponent(id)}`,
          }[key];
          return (
            <InfoItem
              key={key}
              label={t(`resilience.idLabels.${key}`, { defaultValue: key })}
              value={
                <span className="inline-flex min-w-0 items-center gap-1">
                  {to ? (
                    <Button asChild variant="link" size="inline">
                      <Link className="font-mono break-all text-style-code-sm" to={to}>
                        {id}
                      </Link>
                    </Button>
                  ) : key === "deployment_id" ? (
                    <DeploymentId id={id} project={run.project_id} />
                  ) : (
                    <code className="font-mono break-all text-style-code-sm">
                      {id}
                    </code>
                  )}
                  <CopyButton value={id} className="h-6 w-6 shrink-0" />
                </span>
              }
            />
          );
        })}
      </div>
    </Section>
  );
}

function Detail({ run }: { run: ResilienceDetail }) {
  const { t, i18n } = useTranslation("experiments");
  const { seconds, utc } = useEvidenceFormat();
  const measures = [
    ["detection", run.detection_seconds],
    ["recovery", run.recovery_seconds],
    ["impact", run.impact_seconds],
    ["interruption", run.predict_interruption_seconds],
    ["handling", run.handling_seconds],
  ] as const;
  const invariants = Object.entries(run.invariants);
  const hasBusinessIds = Object.keys(run.business_ids).length > 0;
  const grafana = `${grafanaBase}?from=${run.grafana_range.from}&to=${run.grafana_range.to}`;
  const outcomeVariant =
    run.outcome === "passed"
      ? "success"
      : run.outcome === "timeout"
        ? "warning"
        : "danger";

  const progressSteps: ProgressLineStep[] = stampStages.map(({ key, icon }) => {
    const at = run[key];
    return {
      id: key,
      label: t(`resilience.stamps.${key}`),
      icon,
      state: at ? "completed" : run.outcome === "failed" ? "failed" : "pending",
      timestamp: at ? utc(at) : undefined,
      helper: at ? undefined : t("resilience.na"),
    };
  });

  const probeChartData = useMemo(
    () =>
      run.probes.map((probe, idx) => ({
        timestamp: Date.parse(probe.at) || idx,
        value: probe.latency_ms,
      })),
    [run.probes],
  );

  return (
    <div className="flex min-w-0 flex-col gap-page tabular-nums">
      <Card as="section">
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={`${run.scenario} · ${run.variant}`}
            badge={
              <>
                <ResourceId value={run.id} maxLength={7} variant="badge" />
                {run.warmup && (
                  <Badge variant="neutral">{t("resilience.warmup")}</Badge>
                )}
              </>
            }
            action={
              <Button asChild size="md" variant="secondary">
                <a
                  href={grafana}
                  target="_blank"
                  rel="noreferrer"
                  lang={i18n.language}
                >
                  <ExternalLink aria-hidden="true" className="size-4" />
                  {t("resilience.grafana")}
                  <span className="sr-only"> {t("ui.opensNewTab")}</span>
                </a>
              </Button>
            }
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-page">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <InfoItem label={t("seed")} value={run.seed} valueClassName="font-mono" />
            <InfoItem
              label={t("resilience.attempt")}
              value={run.attempt}
              valueClassName="font-mono"
            />
            <InfoItem
              label={t("resilience.revision")}
              value={run.revision}
              valueClassName="font-mono"
            />
            <InfoItem
              label={t("resilience.logicalJobs")}
              value={run.logical_jobs}
              valueClassName="font-mono"
            />
          </div>

          {run.reason && (
            <Callout
              variant={run.outcome === "passed" ? "info" : outcomeVariant}
              title={t(`resilience.${run.outcome}`)}
              description={
                <code className="font-mono break-words text-style-code-sm">
                  {run.reason}
                </code>
              }
            />
          )}
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {measures.map(([key, value]) => (
          <CardSummary
            key={key}
            label={t(`resilience.${key}`)}
            value={seconds(value)}
          />
        ))}
      </div>

      <Section title={t("resilience.timeline")}>
        <div className="overflow-x-auto">
          <ProgressLine steps={progressSteps} className="@container min-w-0" />
        </div>
        {run.timeline.length > 0 && (
          <div className="flex flex-col gap-inline pt-inline">
            <h3 className="text-style-body-strong text-color-foreground">
              {t("resilience.steps")}
            </h3>
            <ol className="flex flex-col gap-tight">
              {run.timeline.map((step, i) => (
                <li
                  key={i}
                  className="flex flex-wrap justify-between gap-2 text-style-caption text-color-muted-foreground"
                >
                  <code className="font-mono text-style-code-sm text-color-foreground">
                    {step.step}
                  </code>
                  <time dateTime={step.at}>{utc(step.at)}</time>
                </li>
              ))}
            </ol>
          </div>
        )}
      </Section>

      <div className={hasBusinessIds ? "grid gap-page lg:grid-cols-2" : "flex flex-col gap-page"}>
        <Section title={t("resilience.invariants")}>
          {invariants.length === 0 ? (
            <Placeholder compact title={t("resilience.na")} />
          ) : (
            <ul className="flex flex-col gap-inline">
              {invariants.map(([name, ok]) => (
                <li key={name} className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-style-code-sm text-color-foreground">
                    {name}
                  </code>
                  <Badge variant={ok ? "success" : "danger"}>
                    {t(ok ? "resilience.held" : "resilience.violated")}
                  </Badge>
                  {run.invariant_reasons[name] && (
                    <span className="wrap-anywhere text-style-caption text-color-muted-foreground">
                      {run.invariant_reasons[name]}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <BusinessIds run={run} />
      </div>

      <Section
        title={t("resilience.probes")}
        description={t("resilience.probeNote", {
          count: run.probes.length,
          seconds: run.probe_seconds,
        })}
      >
        {run.probes.length === 0 ? (
          <Placeholder
            compact
            title={`${t("resilience.na")} · ${run.reason ?? ""}`}
          />
        ) : (
          <div className="flex flex-col gap-section">
            {probeChartData.length >= 2 && (
              <Chart
                data={probeChartData}
                height={160}
                valueFormatter={(v) => t("resilience.ms", { value: Math.round(v) })}
                timeFormatter={(ts) => utc(new Date(ts).toISOString())}
              />
            )}
            <Table
              data={run.probes}
              pageSize={10}
              columns={[
                {
                  id: "at",
                  header: t("resilience.probeTime"),
                  accessorKey: "at",
                  cell: ({ row }) => utc(row.original.at),
                },
                {
                  id: "ok",
                  header: t("resilience.probeOk"),
                  accessorKey: "ok",
                  cell: ({ row }) => (
                    <Badge variant={row.original.ok ? "success" : "danger"}>
                      {t(
                        row.original.ok
                          ? "resilience.ok"
                          : "resilience.probeError",
                      )}
                    </Badge>
                  ),
                },
                {
                  id: "version",
                  header: t("resilience.version"),
                  cell: ({ row }) => row.original.version ?? t("resilience.na"),
                },
                {
                  id: "latency_ms",
                  header: t("resilience.latency"),
                  accessorKey: "latency_ms",
                  cell: ({ row }) =>
                    t("resilience.ms", { value: row.original.latency_ms }),
                },
              ]}
            />
          </div>
        )}
      </Section>

      {run.log_refs.length > 0 && (
        <Section title={t("resilience.logs")}>
          <ul className="flex flex-col gap-tight">
            {run.log_refs.map((ref) => (
              <li
                key={ref}
                className="flex flex-wrap items-center gap-2 wrap-anywhere"
              >
                <code className="font-mono text-style-code-sm text-color-foreground">
                  {ref}
                </code>
                <CopyButton value={ref} className="h-6 w-6 shrink-0" />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

export default function ResilienceRunPage() {
  const { t } = useTranslation("experiments");
  const { search } = useLocation();
  const { runId = "" } = useParams();
  const query = useResilienceRun(runId);
  const headerTitle = query.data
    ? `${query.data.scenario} · ${query.data.variant}`
    : t("resilience.title");
  const backParams = new URLSearchParams(search);
  backParams.set("section", "resilience");
  const backTo = `${routes.experiments}?${backParams.toString()}`;

  return (
    <PageStack className="min-w-0">
      <PageHeader
        title={t("resilience.runDetail")}
        description={t("resilience.runDetailDescription")}
        breadcrumbs={[
          {
            label: t("common:navigation.experiments"),
            to: routes.experiments,
          },
          { label: t("resilience.title"), to: backTo },
          { label: headerTitle },
        ]}
        backLink={{
          to: backTo,
          label: t("resilience.title"),
        }}
      />
      {query.isPending ? (
        <Loading className="min-h-64" />
      ) : query.isError ? (
        <ReportError
          title={t("resilience.missing")}
          error={query.error}
          retry={query.refetch}
        />
      ) : (
        <Detail run={query.data} />
      )}
    </PageStack>
  );
}
