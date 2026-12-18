import type { ComponentProps } from "react";
import { useCtConfigurationAccess } from "@/features/ct/hooks/useCtWorkspaceQueries";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BarChart3, Play, ShieldAlert, SlidersHorizontal } from "lucide-react";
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

type ExperimentsSection = "selfService" | "benchmarks" | "replay";

export default function ExperimentsPage() {
  const { t } = useTranslation("experiments");
  const { selectedModel } = useModelSelection();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const access = useCtConfigurationAccess(selectedModel?.id ?? "");
  const tabs = (["datasets", "revisions", "replay"] as const).filter(
    (tab) => !access.isError && access.data?.[tab],
  );
  const reports = useBenchmarks();
  const replays = useReplays(true);
  const noReports = accessDenied(reports.error);
  const noReplays = accessDenied(replays.error);
  const hasSelfService = Boolean(selectedModel && tabs.length > 0);
  const hasDemoReplay =
    !noReplays &&
    (replays.isPending ||
      replays.isError ||
      (replays.data?.bundles?.length ?? 0) > 0 ||
      (replays.data?.sessions?.length ?? 0) > 0);

  const availableSections: ExperimentsSection[] = [
    ...(hasSelfService ? (["selfService"] as const) : []),
    ...(!noReports ? (["benchmarks"] as const) : []),
    ...(hasDemoReplay ? (["replay"] as const) : []),
  ];

  const requestedSection = params.get("section") as ExperimentsSection | null;
  const defaultSection: ExperimentsSection = !noReports
    ? "benchmarks"
    : hasSelfService
      ? "selfService"
      : "replay";
  const activeSection: ExperimentsSection =
    requestedSection && availableSections.includes(requestedSection)
      ? requestedSection
      : defaultSection;

  function setSection(nextSection: ExperimentsSection) {
    const next = new URLSearchParams(params);
    next.set("section", nextSection);
    setParams(next, { replace: true });
  }

  const pageTabs: ComponentProps<typeof PageTabs>["tabs"] = [
    ...(hasSelfService
      ? [
          {
            label: t("ui.selfServiceTab"),
            icon: SlidersHorizontal,
            isActive: activeSection === "selfService",
            onClick: () => setSection("selfService"),
          },
        ]
      : []),
    ...(!noReports
      ? [
          {
            label: t("title"),
            icon: BarChart3,
            isActive: activeSection === "benchmarks",
            onClick: () => setSection("benchmarks"),
          },
        ]
      : []),
    ...(hasDemoReplay
      ? [
          {
            label: t("replay.title"),
            icon: Play,
            isActive: activeSection === "replay",
            onClick: () => setSection("replay"),
          },
        ]
      : []),
    ...(!noReports
      ? [
          {
            label: t("resilience.title"),
            icon: ShieldAlert,
            isActive: false,
            onClick: () => navigate(routes.resilience),
          },
        ]
      : []),
  ];

  const deniedAll = noReports && noReplays && !tabs.length && !access.isFetching;

  return (
    <div className="flex flex-col w-full flex-1 min-h-0 h-[calc(100vh-7.5rem)] max-h-[calc(100vh-7.5rem)] space-y-6 overflow-hidden">
      <div className="shrink-0">
        <PageHeader title={t("common:navigation.experiments")} />
      </div>

      {deniedAll ? (
        <Placeholder variant="error" title={t("denied")} />
      ) : (
        <Card
          as="section"
          className="flex min-h-0 flex-1 flex-col overflow-hidden shadow-control"
        >
          {pageTabs.length > 0 && (
            <div className="border-b border-border px-6 pt-2 shrink-0 bg-surface">
              <PageTabs tabs={pageTabs} />
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto p-6 custom-scrollbar overscroll-contain flex flex-col space-y-5">
            {activeSection === "selfService" && selectedModel && tabs.length > 0 && (
              <Card padding="md" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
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

            {hasDemoReplay && activeSection === "replay" && (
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
        </Card>
      )}
    </div>
  );
}
