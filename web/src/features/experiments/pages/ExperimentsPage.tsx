import type { ComponentProps } from "react";
import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  useCtConfigurationAccess,
  useRecipes,
  useReplayScenarios,
  useReplaySessions,
  useRevisions,
} from "@/features/ct/hooks/useCtWorkspaceQueries";
import type { ReplaySession } from "@/features/ct/api/replayApi";
import { CompareRuns } from "@/features/ct/components/replay/CompareRuns";
import { MatrixWorkspace } from "@/features/ct/components/replay/MatrixWorkspace";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  BarChart3,
  GitCompare,
  Grid2x2,
  Play,
  ShieldAlert,
} from "lucide-react";
import { routes } from "@/app/router/paths";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Stack } from "@/shared/components/layout/Stack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { StatusBadge } from "@/shared/components/ui/StatusBadge";
import {
  ReportError,
  ReportMeta,
} from "@/features/experiments/components/ReportMeta";
import { useBenchmarks } from "@/features/experiments/hooks/useBenchmarks";
import { useReplays } from "@/features/experiments/hooks/useReplays";
import { accessDenied } from "@/features/experiments/api/experimentsApi";
import { ReplayCatalogSection } from "@/features/experiments/components/ReplayCatalog";
import { ReplayError } from "@/features/experiments/components/ReplayDetails";

type ExperimentsSection = "runs" | "compare" | "matrix" | "benchmarks";

export default function ExperimentsPage() {
  const { t } = useTranslation("experiments");
  const { models = [], selectedModel } = useModelSelection();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [overrideProjectId, setOverrideProjectId] = useState<string>("");

  const activeProject =
    models.find((item) => item.id === overrideProjectId) ?? selectedModel;
  const activeProjectId = activeProject?.id ?? "";

  const access = useCtConfigurationAccess(activeProjectId);
  const tabs = (["datasets", "revisions", "replay"] as const).filter(
    (tab) => !access.isError && access.data?.[tab],
  );
  const canReplaySelfService = Boolean(
    activeProjectId && !access.isError && access.data?.replay,
  );
  const canRevisions = Boolean(
    activeProjectId && !access.isError && access.data?.revisions,
  );
  const hasSelfService = Boolean(activeProjectId && tabs.length > 0);

  const reports = useBenchmarks();
  const replays = useReplays(true);
  const noReports = accessDenied(reports.error);
  const noReplays = accessDenied(replays.error);
  const hasDemoReplay =
    !noReplays &&
    (replays.isPending ||
      replays.isError ||
      (replays.data?.bundles?.length ?? 0) > 0 ||
      (replays.data?.sessions?.length ?? 0) > 0);

  const hasRunsSection = hasSelfService || hasDemoReplay;

  const availableSections: ExperimentsSection[] = [
    ...(hasRunsSection ? (["runs"] as const) : []),
    ...(canReplaySelfService ? (["compare", "matrix"] as const) : []),
    ...(!noReports ? (["benchmarks"] as const) : []),
  ];

  const rawSection = params.get("section");
  const normalizedSection: ExperimentsSection | null =
    rawSection === "selfService" || rawSection === "replay"
      ? "runs"
      : rawSection === "runs" ||
          rawSection === "compare" ||
          rawSection === "matrix" ||
          rawSection === "benchmarks"
        ? rawSection
        : null;

  const defaultSection: ExperimentsSection = !noReports
    ? "benchmarks"
    : hasRunsSection
      ? "runs"
      : "benchmarks";
  const activeSection: ExperimentsSection =
    normalizedSection && availableSections.includes(normalizedSection)
      ? normalizedSection
      : defaultSection;

  const sessionsQuery = useReplaySessions(
    activeProjectId,
    canReplaySelfService &&
      (activeSection === "runs" || activeSection === "compare"),
  );
  const scenariosQuery = useReplayScenarios(
    activeProjectId,
    canReplaySelfService && activeSection === "compare",
  );
  const revisionsQuery = useRevisions(
    activeProjectId,
    canRevisions && activeSection === "matrix",
  );
  const recipesQuery = useRecipes(
    activeProjectId,
    canReplaySelfService && canRevisions && activeSection === "matrix",
  );
  const candidateEnabled =
    !recipesQuery.isError && recipesQuery.data?.candidate_enabled === true;

  function setSection(nextSection: ExperimentsSection) {
    const next = new URLSearchParams(params);
    next.set("section", nextSection);
    setParams(next, { replace: true });
  }

  function openSessionInCt(sessionId: string, openReport = false) {
    if (!activeProjectId) return;
    const query = new URLSearchParams({ tab: "replay", session: sessionId });
    if (openReport) query.set("view", "report");
    navigate(`${routes.projectCt(activeProjectId)}?${query.toString()}`);
  }

  const pageTabs: ComponentProps<typeof PageTabs>["tabs"] = [
    ...(hasRunsSection
      ? [
          {
            label: t("ui.selfServiceTab"),
            icon: Play,
            isActive: activeSection === "runs",
            onClick: () => setSection("runs"),
          },
        ]
      : []),
    ...(canReplaySelfService
      ? [
          {
            label: t("ui.compareTab"),
            icon: GitCompare,
            isActive: activeSection === "compare",
            onClick: () => setSection("compare"),
          },
          {
            label: t("ui.matrixTab"),
            icon: Grid2x2,
            isActive: activeSection === "matrix",
            onClick: () => setSection("matrix"),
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
          {
            label: t("resilience.title"),
            icon: ShieldAlert,
            isActive: false,
            onClick: () => navigate(routes.resilience),
          },
        ]
      : []),
  ];

  const sessionColumns: ColumnDef<ReplaySession>[] = [
    {
      accessorKey: "id",
      header: t("ui.sessionId"),
      cell: ({ row }) => <ResourceId value={row.original.id} />,
    },
    {
      accessorKey: "mode",
      header: t("replay.mode"),
      cell: ({ row }) => row.original.mode,
    },
    {
      accessorKey: "state",
      header: t("common:fields.status"),
      cell: ({ row }) => <StatusBadge status={row.original.state} />,
    },
    {
      id: "progress",
      header: t("replay.windows"),
      cell: ({ row }) => (
        <span className="font-mono">
          {row.original.cursor} / {row.original.total_windows}
        </span>
      ),
    },
    {
      id: "actions",
      header: t("common:fields.actions"),
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => openSessionInCt(row.original.id)}
        >
          {t("ui.openSession")}
        </Button>
      ),
    },
  ];

  const deniedAll = noReports && noReplays && !tabs.length && !access.isFetching;

  const projectContextBar =
    models.length > 0 &&
    (activeSection === "runs" ||
      activeSection === "compare" ||
      activeSection === "matrix") ? (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-full sm:w-64">
          <Select
            size="md"
            aria-label={t("ui.projectContextLabel")}
            value={activeProjectId}
            onChange={setOverrideProjectId}
            placeholder={t("ui.selectProjectPlaceholder")}
            options={models.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
          />
        </div>
        {activeProjectId && canReplaySelfService && (
          <Button asChild size="sm" variant="secondary">
            <Link to={`${routes.projectCt(activeProjectId)}?tab=replay`}>
              {t("ui.openReplayConsole")}
            </Link>
          </Button>
        )}
      </div>
    ) : null;

  return (
    <PageStack
      fillHeight
      className="h-[calc(100vh-7.5rem)] max-h-[calc(100vh-7.5rem)] w-full overflow-hidden"
    >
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
            <div className="border-b border-border px-page pt-inline shrink-0 bg-surface">
              <PageTabs tabs={pageTabs} />
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto p-page custom-scrollbar overscroll-contain flex flex-col gap-page">
            {projectContextBar}

            {activeSection === "runs" && (
              <Stack gap="page">
                {activeProject && tabs.length > 0 && (
                  <Card padding="md" className="flex flex-col gap-section">
                    <div className="flex flex-wrap items-center justify-between gap-group">
                      <div className="flex min-w-0 flex-col gap-tight">
                        <p className="text-style-body-strong text-color-foreground">
                          {t("ui.selfServiceTitle", {
                            project: activeProject.name,
                          })}
                        </p>
                        <p className="text-style-caption text-color-muted-foreground">
                          {t("ui.selfServiceDescription")}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-inline">
                        {tabs.map((tab) => (
                          <Button
                            key={tab}
                            size="sm"
                            variant="secondary"
                            asChild
                          >
                            <Link
                              to={
                                routes.projectCt(activeProject.id) +
                                "?tab=" +
                                tab
                              }
                            >
                              {t("ct:tabs." + tab)}
                            </Link>
                          </Button>
                        ))}
                      </div>
                    </div>
                  </Card>
                )}

                {canReplaySelfService && (
                  <Table
                    columns={sessionColumns}
                    data={sessionsQuery.data ?? []}
                    getRowId={(row) => row.id}
                    loading={sessionsQuery.isLoading}
                    emptyMessage={t("replay.noSessions")}
                  />
                )}

                {hasDemoReplay && (
                  <Stack>
                    {replays.isPending ? (
                      <Loading className="min-h-48" />
                    ) : replays.isError ? (
                      <ReplayError
                        error={replays.error}
                        retry={replays.refetch}
                      />
                    ) : (
                      <ReplayCatalogSection catalog={replays.data} />
                    )}
                  </Stack>
                )}
              </Stack>
            )}

            {activeSection === "compare" &&
              (canReplaySelfService ? (
                sessionsQuery.isPending ? (
                  <Loading className="min-h-48" />
                ) : (
                  <CompareRuns
                    sessions={sessionsQuery.data ?? []}
                    scenarios={scenariosQuery.data}
                    openSession={openSessionInCt}
                  />
                )
              ) : (
                <Placeholder title={t("ui.noProjectSelected")} />
              ))}

            {activeSection === "matrix" &&
              (canReplaySelfService ? (
                revisionsQuery.isPending ? (
                  <Loading className="min-h-48" />
                ) : (
                  <MatrixWorkspace
                    projectId={activeProjectId}
                    revisions={revisionsQuery.data ?? []}
                    candidateEnabled={candidateEnabled}
                    openSession={openSessionInCt}
                  />
                )
              ) : (
                <Placeholder title={t("ui.noProjectSelected")} />
              ))}

            {!noReports && activeSection === "benchmarks" && (
              <Stack>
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
                        <li
                          key={report.id}
                          className="flex flex-col gap-group p-section"
                        >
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
              </Stack>
            )}
          </div>
        </Card>
      )}
    </PageStack>
  );
}
