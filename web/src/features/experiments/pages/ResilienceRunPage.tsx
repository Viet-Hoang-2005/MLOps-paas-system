import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { routes } from "@/app/router/paths";
import { getDeployment } from "@/features/deployments/api/deploymentApi";
import { ReportError } from "@/features/experiments/components/ReportMeta";
import { Outcome } from "@/features/experiments/components/ResilienceEvidence";
import {
  useEvidenceFormat,
  useResilienceRun,
} from "@/features/experiments/hooks/useResilience";
import { experimentsQueryKeys } from "@/features/experiments/queryKeys";
import type { ResilienceDetail } from "@/features/experiments/types";
import { Loading } from "@/shared/components/feedback/Loading";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { Table } from "@/shared/components/data-display/Table";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";

const grafanaBase =
  "https://grafana.mlops-nids-nt114.id.vn/d/ct-resilience/ct-resilience";
const stamps = [
  "injected_at",
  "detected_at",
  "restored_at",
  "recovered_at",
] as const;
const linkClass =
  "text-color-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card as="section" padding="md" className="min-w-0 space-y-3">
      <h2 className="text-style-section-title">{title}</h2>
      {children}
    </Card>
  );
}

function DeploymentId({ id, project }: { id: string; project: string }) {
  const build = useQuery({
    queryKey: experimentsQueryKeys.resilienceDeployment(id),
    queryFn: () => getDeployment(id),
    retry: false,
  });
  return build.data ? (
    <Link
      className={linkClass}
      to={`/dashboard/deployment/run/${project}/${build.data.build_id}?deploymentId=${id}`}
    >
      {id}
    </Link>
  ) : (
    <code>{id}</code>
  );
}

function BusinessIds({ run }: { run: ResilienceDetail }) {
  const { t } = useTranslation("experiments");
  const project = encodeURIComponent(run.project_id);
  const entries = Object.entries(run.business_ids);
  if (!entries.length) return null;
  return (
    <Section title={t("resilience.ids")}>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
        {entries.map(([key, id]) => {
          const to = {
            maintenance_run_id: `/dashboard/projects/${project}/ct?tab=runs&id=${encodeURIComponent(id)}`,
            version_id: `/dashboard/projects/${project}/evolution?versionId=${encodeURIComponent(id)}`,
          }[key];
          return (
            <div key={key} className="contents">
              <dt className="text-color-muted-foreground">
                {t(`resilience.idLabels.${key}`, { defaultValue: key })}
              </dt>
              <dd className="min-w-0 break-all text-style-code-sm">
                {to ? (
                  <Link className={linkClass} to={to}>
                    <span>{id}</span>
                  </Link>
                ) : key === "deployment_id" ? (
                  <DeploymentId id={id} project={run.project_id} />
                ) : (
                  <code>{id}</code>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </Section>
  );
}

function Detail({ run }: { run: ResilienceDetail }) {
  const { t, i18n } = useTranslation("experiments");
  const { seconds, utc } = useEvidenceFormat();
  const na = (value: number | null) => seconds(value, run.reason);
  const measures = [
    ["detection", run.detection_seconds],
    ["recovery", run.recovery_seconds],
    ["impact", run.impact_seconds],
    ["interruption", run.predict_interruption_seconds],
    ["handling", run.handling_seconds],
  ] as const;
  const invariants = Object.entries(run.invariants);
  const grafana = `${grafanaBase}?from=${run.grafana_range.from}&to=${run.grafana_range.to}`;
  return (
    <div className="min-w-0 space-y-5 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Outcome run={run} />
          <p className="text-style-caption text-color-muted-foreground">
            {t("resilience.meta", {
              seed: run.seed,
              attempt: run.attempt,
              revision: run.revision,
              jobs: run.logical_jobs,
            })}
          </p>
        </div>
        <Button asChild variant="secondary">
          <a
            href={grafana}
            target="_blank"
            rel="noreferrer"
            lang={i18n.language}
          >
            <ExternalLink aria-hidden className="size-4" />
            {t("resilience.grafana")}
          </a>
        </Button>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={t("resilience.timeline")}>
          <ol className="space-y-2">
            {stamps.map((key) => (
              <li key={key} className="flex flex-wrap justify-between gap-2">
                <span className="text-color-muted-foreground">
                  {t(`resilience.stamps.${key}`)}
                </span>
                {run[key] ? (
                  <time dateTime={run[key]}>{utc(run[key])}</time>
                ) : (
                  <span>{seconds(null, run.reason)}</span>
                )}
              </li>
            ))}
          </ol>
          {run.timeline.length > 0 && (
            <>
              <h3 className="text-style-label">{t("resilience.steps")}</h3>
              <ol className="space-y-1">
                {run.timeline.map((step, i) => (
                  <li
                    key={i}
                    className="flex flex-wrap justify-between gap-2 text-style-caption"
                  >
                    <code>{step.step}</code>
                    <time dateTime={step.at}>{utc(step.at)}</time>
                  </li>
                ))}
              </ol>
            </>
          )}
        </Section>
        <Section title={t("resilience.measures")}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2">
            {measures.map(([key, value]) => (
              <div key={key} className="contents">
                <dt className="text-color-muted-foreground">
                  {t(`resilience.${key}`)}
                </dt>
                <dd className="text-right">{na(value)}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={t("resilience.invariants")}>
          {invariants.length === 0 ? (
            <p>{t("resilience.na")}</p>
          ) : (
            <ul className="space-y-2">
              {invariants.map(([name, ok]) => (
                <li key={name} className="flex flex-wrap items-center gap-2">
                  <code>{name}</code>
                  <Badge variant={ok ? "success" : "danger"}>
                    {t(ok ? "resilience.held" : "resilience.violated")}
                  </Badge>
                  {run.invariant_reasons[name] && (
                    <span className="break-all text-style-caption text-color-muted-foreground">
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
      <Section title={t("resilience.probes")}>
        <p className="text-style-caption text-color-muted-foreground">
          {t("resilience.probeNote", {
            count: run.probes.length,
            seconds: run.probe_seconds,
          })}
        </p>
        {run.probes.length === 0 ? (
          <p>
            {t("resilience.na")} · {run.reason}
          </p>
        ) : (
          <Table
            data={run.probes}
            pageSize={10}
            columns={[
              {
                header: t("resilience.probeTime"),
                cell: ({ row }) => utc(row.original.at),
              },
              {
                header: t("resilience.probeOk"),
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
                header: t("resilience.version"),
                cell: ({ row }) => row.original.version ?? t("resilience.na"),
              },
              {
                header: t("resilience.latency"),
                cell: ({ row }) =>
                  t("resilience.ms", { value: row.original.latency_ms }),
              },
            ]}
          />
        )}
      </Section>
      {run.log_refs.length > 0 && (
        <Section title={t("resilience.logs")}>
          <ul className="space-y-1">
            {run.log_refs.map((ref) => (
              <li key={ref} className="break-all">
                <code className="text-style-code-sm">{ref}</code>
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
  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        title={t("resilience.title")}
        backLink={{
          to: routes.resilience + search,
          label: t("resilience.title"),
        }}
      >
        <code className="break-all text-style-code-sm">{runId}</code>
      </PageHeader>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ReportError
          title={t("resilience.missing")}
          error={query.error}
          retry={query.refetch}
        />
      ) : (
        <Detail run={query.data} />
      )}
    </div>
  );
}
