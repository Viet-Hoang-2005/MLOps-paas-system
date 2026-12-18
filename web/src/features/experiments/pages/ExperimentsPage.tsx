import { useSelfService } from "@/features/ct/selfService/useSelfService";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import {
  ReportError,
  ReportMeta,
} from "@/features/experiments/components/ReportMeta";
import { useBenchmarks } from "@/features/experiments/hooks/useBenchmarks";
import { useReplays } from "@/features/experiments/hooks/useReplays";
import { accessDenied } from "@/features/experiments/api/experimentsApi";
import { ReplayCatalogSection } from "@/features/experiments/components/ReplayCatalog";
import { ReplayError } from "@/features/experiments/components/ReplayDetails";

export default function ExperimentsPage() {
  const { t } = useTranslation("experiments");
  const { selectedModel } = useModelSelection();
  const [params, setParams] = useSearchParams();
  const access = useSelfService(selectedModel?.id ?? "");
  const tabs = (["datasets", "revisions", "replay"] as const).filter(
    (tab) => !access.isError && access.data?.[tab],
  );
  const reports = useBenchmarks();
  const replays = useReplays(true);
  const noReports = accessDenied(reports.error);
  const noReplays = accessDenied(replays.error);

  const hasBoth = !noReports && !noReplays;
  const requestedSection = params.get("section");
  const activeSection: "benchmarks" | "replay" = !hasBoth
    ? noReplays
      ? "benchmarks"
      : "replay"
    : requestedSection === "replay"
      ? "replay"
      : "benchmarks";

  function setSection(nextSection: "benchmarks" | "replay") {
    const next = new URLSearchParams(params);
    next.set("section", nextSection);
    setParams(next, { replace: true });
  }

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        title={t("common:navigation.experiments")}
        actions={
          !noReports && (
            <Button asChild variant="secondary">
              <Link to={routes.resilience}>{t("resilience.title")}</Link>
            </Button>
          )
        }
      />

      {selectedModel && tabs.length > 0 && (
        <Card padding="sm" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-style-body-strong text-color-foreground">
                {t("ui.selfServiceTitle", { project: selectedModel.name })}
              </p>
              <p className="text-style-caption text-color-muted-foreground">
                {t("ui.selfServiceDescription")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {tabs.map((tab) => (
                <Button key={tab} size="sm" variant="secondary" asChild>
                  <Link
                    to={routes.projectCt(selectedModel.id) + "?tab=" + tab}
                  >
                    {t("ct:tabs." + tab)}
                  </Link>
                </Button>
              ))}
            </div>
          </div>
        </Card>
      )}

      {noReports && noReplays && !tabs.length && !access.isFetching && (
        <Placeholder variant="error" title={t("denied")} />
      )}

      {hasBoth && (
        <PageTabs
          bordered
          tabs={[
            {
              label: t("title"),
              isActive: activeSection === "benchmarks",
              onClick: () => setSection("benchmarks"),
            },
            {
              label: t("replay.title"),
              isActive: activeSection === "replay",
              onClick: () => setSection("replay"),
            },
          ]}
        />
      )}

      {!noReplays && activeSection === "replay" && (
        <div className="space-y-4">
          {replays.isPending ? (
            <Loading className="min-h-48" />
          ) : replays.isError ? (
            <ReplayError error={replays.error} retry={replays.refetch} />
          ) : (
            <ReplayCatalogSection catalog={replays.data} />
          )}
        </div>
      )}

      {!noReports && activeSection === "benchmarks" && (
        <div className="space-y-4">
          <Title title={t("title")} className="mb-0" />
          {reports.isPending ? (
            <Loading className="min-h-48" />
          ) : reports.isError ? (
            <ReportError error={reports.error} retry={reports.refetch} />
          ) : !reports.data.length ? (
            <Placeholder title={t("empty")} />
          ) : (
            <Card padding="none">
              <ul className="divide-y divide-border">
                {reports.data.map((report) => (
                  <li key={report.id} className="space-y-3 p-5">
                    <Button asChild variant="link" size="inline">
                      <Link
                        className="wrap-anywhere text-style-heading"
                        to={routes.benchmark(report.id)}
                      >
                        {report.name}
                      </Link>
                    </Button>
                    <ReportMeta report={report} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
