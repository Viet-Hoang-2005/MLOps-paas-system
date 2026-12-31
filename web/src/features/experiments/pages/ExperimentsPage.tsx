import type { ComponentProps } from "react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  useCtConfigurationAccess,
  useRecipes,
  useReplayScenarios,
  useReplaySessions,
  useRevisions,
} from "@/features/ct/hooks/useCtWorkspaceQueries";
import {
  replayApi as ctReplayApi,
  type ReplaySession,
} from "@/features/ct/api/replayApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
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
  TriangleAlert,
} from "lucide-react";
import { routes } from "@/app/router/paths";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import {
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import { Table } from "@/shared/components/data-display/Table";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Stack } from "@/shared/components/layout/Stack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Divider } from "@/shared/components/ui/Divider";
import { Select } from "@/shared/components/ui/Select";
import { StatusBadge } from "@/shared/components/ui/StatusBadge";
import { ReportError } from "@/features/experiments/components/ReportMeta";
import type { Benchmark } from "@/features/experiments/types";
import { useBenchmarks } from "@/features/experiments/hooks/useBenchmarks";
import { useReplays } from "@/features/experiments/hooks/useReplays";
import { accessDenied } from "@/features/experiments/api/experimentsApi";
import { ReplayCatalogSection } from "@/features/experiments/components/ReplayCatalog";
import { ReplayError } from "@/features/experiments/components/ReplayDetails";
import { ResilienceSection } from "@/features/experiments/pages/ResiliencePage";

type ExperimentsSection =
  | "runs"
  | "compare"
  | "matrix"
  | "benchmarks"
  | "resilience";

export default function ExperimentsPage() {
  const { t } = useTranslation("experiments");
  const client = useQueryClient();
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
    (noReports ||
      replays.isPending ||
      replays.isError ||
      (replays.data?.bundles?.length ?? 0) > 0 ||
      (replays.data?.sessions?.length ?? 0) > 0);

  const hasRunsSection = hasSelfService || hasDemoReplay;

  const availableSections: ExperimentsSection[] = [
    ...(hasRunsSection ? (["runs"] as const) : []),
    ...(canReplaySelfService ? (["compare", "matrix"] as const) : []),
    ...(!noReports ? (["benchmarks", "resilience"] as const) : []),
  ];

  const rawSection = params.get("section");
  const normalizedSection: ExperimentsSection | null =
    rawSection === "selfService" || rawSection === "replay"
      ? "runs"
      : rawSection === "runs" ||
          rawSection === "compare" ||
          rawSection === "matrix" ||
          rawSection === "benchmarks" ||
          rawSection === "resilience"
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
    if (nextSection !== "resilience") {
      for (const key of [
        "scenario",
        "variant",
        "outcome",
        "project_id",
        "from",
        "to",
      ]) {
        next.delete(key);
      }
    }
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
            isActive: activeSection === "resilience",
            onClick: () => setSection("resilience"),
          },
        ]
      : []),
  ];

  const sessionColumns: ColumnDef<ReplaySession>[] = [
    {
      accessorKey: "display_name",
      header: t("ui.name"),
      cell: ({ row }) => {
        const item = row.original;
        const name = item.display_name || defaultDisplayName("replay", item.id);
        return (
          <EditableResourceName
            mode="popover"
            name={name}
            isDefaultName={item.is_default_name ?? !item.display_name}
            onSave={async (nextName) => {
              await ctReplayApi.renameSession(item.id, nextName);
              await client.invalidateQueries({
                queryKey: ctQueryKeys.replaySessions(activeProjectId),
              });
              toast.success(t("ui.sessionNameUpdated"));
            }}
          />
        );
      },
    },
    {
      accessorKey: "id",
      header: t("ui.sessionId"),
      cell: ({ row }) => <ResourceId value={row.original.id} maxLength={8} />,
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

  const benchmarkColumns: ColumnDef<Benchmark>[] = [
    {
      accessorKey: "name",
      header: t("ui.benchmarkColumns.report"),
      cell: ({ row: { original } }) => (
        <Button asChild variant="link" size="inline">
          <Link to={routes.benchmark(original.id)}>{original.name}</Link>
        </Button>
      ),
    },
    {
      accessorKey: "source_kind",
      header: t("ui.benchmarkColumns.source"),
      cell: ({ row: { original } }) => (
        <Badge
          variant={original.source_kind === "fixture" ? "warning" : "info"}
        >
          {t(`source.${original.source_kind}`)}
        </Badge>
      ),
    },
    {
      accessorKey: "version",
      header: t("ui.benchmarkColumns.version"),
      cell: ({ row: { original } }) => (
        <span className="font-mono whitespace-nowrap">
          {`v${original.version}`}
        </span>
      ),
    },
    {
      id: "seeds",
      header: t("ui.benchmarkColumns.seeds"),
      accessorFn: (row) => row.seeds_present.join(", "),
      cell: ({ row: { original } }) => (
        <span className="font-mono whitespace-nowrap text-color-foreground">
          {original.seeds_present.join(", ") || "—"}
        </span>
      ),
    },
    {
      id: "coverage",
      header: t("ui.benchmarkColumns.coverage"),
      accessorFn: (row) =>
        row.expected_seeds.length - row.missing_seeds.length,
      cell: ({ row: { original } }) => {
        const missing = original.missing_seeds;
        const done = original.expected_seeds.length - missing.length;
        const total = original.expected_seeds.length;
        return total > 0 ? (
          <Badge variant={missing.length === 0 ? "success" : "warning"}>
            {t("coverage", { done, total })}
          </Badge>
        ) : (
          <span>—</span>
        );
      },
    },
    {
      accessorKey: "checksum",
      header: t("ui.benchmarkColumns.checksum"),
      enableSorting: false,
      cell: ({ row: { original } }) => (
        <ResourceId value={original.checksum} maxLength={7} />
      ),
    },
    {
      id: "notes",
      header: t("ui.benchmarkColumns.notes"),
      enableSorting: false,
      cell: ({ row: { original } }) => {
        const missing = original.missing_seeds;
        if (!missing.length) {
          return <span className="text-color-muted-foreground">—</span>;
        }
        return (
          <span className="inline-flex items-center gap-1 whitespace-nowrap text-style-body text-color-warning">
            <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>
              {t(
                original.source_kind === "pilot"
                  ? "missingPilot"
                  : "missing",
                { seeds: missing.join(", ") },
              )}
            </span>
          </span>
        );
      },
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
              label: formatResourceLabel(item.name, item.id),
            }))}
          />
        </div>
        {activeProjectId &&
          canReplaySelfService &&
          !(
            activeSection === "runs" &&
            activeProject &&
            tabs.includes("replay")
          ) && (
            <Button asChild size="md" variant="secondary">
              <Link to={`${routes.projectCt(activeProjectId)}?tab=replay`}>
                {t("ui.openReplayConsole")}
              </Link>
            </Button>
          )}
      </div>
    ) : null;

  return (
    <PageStack className="w-full">
      <PageHeader
        title={t("common:navigation.experiments")}
        description={t("pageDescription")}
      />

      {deniedAll ? (
        <Placeholder variant="error" title={t("denied")} />
      ) : (
        <>
          {pageTabs.length > 0 && <PageTabs bordered tabs={pageTabs} />}

          {projectContextBar}

            {activeSection === "runs" && (
              <Stack gap="page">
                {activeProject && tabs.length > 0 && (
                  <Card padding="md" className="flex flex-col gap-section">
                    <div className="flex flex-wrap items-center justify-between gap-group">
                      <div className="flex min-w-0 flex-col gap-tight">
                        <p className="text-style-heading text-color-foreground">
                          {t("ui.selfServiceTitle", {
                            project: activeProject.name,
                          })}
                        </p>
                        <p className="text-style-body text-color-muted-foreground">
                          {t("ui.selfServiceDescription")}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-inline">
                        {tabs.map((tab) => (
                          <Button
                            key={tab}
                            size="md"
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
                  <Stack as="section" gap="group">
                    <Title title={t("replay.selfServiceSessions")} />
                    <Table
                      columns={sessionColumns}
                      data={sessionsQuery.data ?? []}
                      getRowId={(row) => row.id}
                      loading={sessionsQuery.isLoading}
                      emptyMessage={t("replay.noSessions")}
                    />
                  </Stack>
                )}

                {canReplaySelfService && hasDemoReplay && <Divider />}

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
              <Stack gap="group">
                <Title title={t("title")} />
                {reports.isPending ? (
                  <Loading className="min-h-48" />
                ) : reports.isError ? (
                  <ReportError error={reports.error} retry={reports.refetch} />
                ) : !reports.data.length ? (
                  <Placeholder title={t("empty")} />
                ) : (
                  <Table
                    columns={benchmarkColumns}
                    data={reports.data}
                    getRowId={(row) => row.id}
                    emptyMessage={t("empty")}
                  />
                )}
              </Stack>
            )}
            {!noReports && activeSection === "resilience" && (
              <ResilienceSection models={models} />
            )}
        </>
      )}
    </PageStack>
  );
}
