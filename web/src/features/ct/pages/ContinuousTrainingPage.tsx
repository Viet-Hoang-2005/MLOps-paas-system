import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { accessStatus, ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { LiveCtBanner } from "@/features/ct/components/revisions/LiveCtBanner";
import {
  useRecipes,
  useCtConfigurationAccess,
} from "@/features/ct/hooks/useCtWorkspaceQueries";
import { getApiErrorMessage } from "@/shared/api/errors";
import { toast } from "@/shared/lib/toastStore";
import {
  useNavigate,
  Navigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Settings, RefreshCw } from "lucide-react";
import { routes } from "@/app/router/paths";
import { CtContent } from "@/features/ct/components/CtContent";
import { CtDangerZone } from "@/features/ct/components/CtDangerZone";
import { Overview } from "@/features/ct/components/Overview";
import { useCtOverview } from "@/features/ct/hooks/useCtQueries";
import {
  EvidenceWindowDetail,
  EvidenceWindows,
} from "@/features/ct/components/EvidenceWindows";
import {
  LabelRequestDetails,
  LabelRequests,
} from "@/features/ct/components/LabelRequests";
import {
  MaintenanceRunDetails,
  MaintenanceRuns,
} from "@/features/ct/components/MaintenanceRuns";
import { CtHistory } from "@/features/ct/components/CtHistory";
import { labelRequestStatuses } from "@/features/ct/status";
import type { LabelRequestStatus } from "@/features/ct/types";
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Button } from "@/shared/components/ui/Button";
import { SegmentedControl } from "@/shared/components/ui/SegmentedControl";
import { Select } from "@/shared/components/ui/Select";

const configTabs = [
  "setup",
  "datasets",
  "revisions",
  "automation",
  "configuration",
] as const;
type CtConfigTab = (typeof configTabs)[number];

const CtWorkspace = lazy(() => import("@/features/ct/components/CtWorkspace"));
const tabs = [
  "overview",
  "setup",
  "datasets",
  "revisions",
  "automation",
  "replay",
  "windows",
  "labels",
  "runs",
  "configuration",
  "history",
  "danger",
] as const;
type CtTab = (typeof tabs)[number];
type CtPillar =
  | "overview"
  | "operations"
  | "configuration"
  | "replay"
  | "history"
  | "danger";
const filters: readonly string[] = [...labelRequestStatuses, "all"];

function pillarOf(tab: CtTab): CtPillar {
  if (tab === "overview") return "overview";
  if (tab === "windows" || tab === "labels" || tab === "runs")
    return "operations";
  if (tab === "replay") return "replay";
  if (tab === "history") return "history";
  if (tab === "danger") return "danger";
  return "configuration";
}

export default function ContinuousTrainingPage() {
  const { modelId } = useParams();
  const [params] = useSearchParams();
  if (!modelId) return <SelectProject />;
  const tabValue = params.get("tab");
  const redirectConfigTab = configTabs.find((item) => item === tabValue);
  if (redirectConfigTab) {
    const next = new URLSearchParams(params);
    next.set("tab", redirectConfigTab);
    return (
      <Navigate
        to={{
          pathname: routes.projectCtConfigure(modelId),
          search: next.toString(),
        }}
        replace
      />
    );
  }
  return <CtProject key={modelId} projectId={modelId} />;
}

function SelectProject() {
  const { t } = useTranslation("ct");
  const { selectedModel, loading } = useModelSelection();
  const [params] = useSearchParams();
  if (loading) return <Loading className="min-h-64" />;
  if (selectedModel) {
    return (
      <Navigate
        to={{
          pathname: routes.projectCt(selectedModel.id),
          search: params.toString(),
        }}
        replace
      />
    );
  }
  return (
    <PageStack>
      <PageHeader
        title={t("title")}
        description={t("pageDescription")}
        actions={<ProjectPageSelect />}
      />
      <Placeholder
        title={t("selectProject.title")}
        description={t("selectProject.description")}
      />
    </PageStack>
  );
}

function CtProject({ projectId }: { projectId: string }) {
  const { t } = useTranslation("ct");
  const navigate = useNavigate();
  const query = useCtConfigurationAccess(projectId);
  const access = query.isError ? undefined : query.data;
  const canCheckAutomation = !!access?.candidate && !!access.revisions;
  const recipes = useRecipes(projectId, canCheckAutomation);
  const candidateEnabled =
    !recipes.isError && recipes.data?.candidate_enabled === true;
  const denied = accessStatus(query.error) === 403;
  const unavailable = accessStatus(query.error) === 404;
  const [params, setParams] = useSearchParams();
  const tabValue = params.get("tab");
  const id = params.get("id");
  const tab: CtTab =
    tabs.find((item) => item === tabValue) ??
    (id || params.has("page") ? "windows" : "overview");
  const pillar = pillarOf(tab);
  const labelView: "requests" | "inbox" =
    params.get("subview") === "inbox" ? "inbox" : "requests";
  const episode = params.get("episode_key") || undefined;
  const client = useQueryClient();
  const [liveBusy, setLiveBusy] = useState(false);
  const [selectedLiveRevisionId, setSelectedLiveRevisionId] = useState("");
  const overview = useCtOverview(
    projectId,
    episode,
    pillar === "overview" || (pillar === "operations" && !id && labelView !== "inbox"),
  );
  const canCheckReadyBanner = Boolean(
    projectId &&
      tab === "overview" &&
      overview.data &&
      !overview.data.configured &&
      access?.revisions,
  );
  const liveStatusQuery = useQuery({
    queryKey: ctQueryKeys.liveStatus(projectId),
    queryFn: ({ signal }) => ctWorkspaceApi.liveStatus(projectId, signal),
    enabled: canCheckReadyBanner,
    retry: false,
  });
  const revisionsQuery = useQuery({
    queryKey: ctQueryKeys.revisions(projectId),
    queryFn: ({ signal }) => ctWorkspaceApi.revisions(projectId, signal),
    enabled: canCheckReadyBanner,
    retry: false,
  });
  const readyLiveRevisions = (revisionsQuery.data ?? [])
    .filter(
      (rev) =>
        rev.state === "published" &&
        rev.document.mode === "live" &&
        rev.baseline === "ready" &&
        (rev.document.cutover.mode !== "automatic" ||
          Boolean(access?.automatic_cutover)),
    )
    .sort((a, b) => b.revision - a.revision);
  const readyLiveRevision =
    readyLiveRevisions.find((rev) => rev.id === selectedLiveRevisionId) ??
    readyLiveRevisions[0];
  const isSelfService =
    tab === "setup" ||
    tab === "datasets" ||
    tab === "revisions" ||
    tab === "replay" ||
    tab === "automation";
  const configSubtabs: CtTab[] = [
    ...(access?.revisions || access?.datasets ? (["setup"] as const) : []),
    ...(access?.datasets ? (["datasets"] as const) : []),
    ...(access?.revisions ? (["revisions"] as const) : []),
    ...(candidateEnabled && access?.revisions ? (["automation"] as const) : []),
    ...(access?.research ? (["configuration"] as const) : []),
  ];
  const configurationTab: CtTab | null = configSubtabs[0] ?? null;
  const episodeKeys = overview.data?.configured ? overview.data.episode_keys : [];
  const opsValue = tab === "labels" && labelView === "inbox" ? "inbox" : tab;
  const resolvedEpisode =
    episode ??
    (overview.data?.configured
      ? (overview.data.episode_key ?? episodeKeys[0])
      : undefined);
  const selected =
    episode ??
    (pillar === "overview" || (pillar === "operations" && opsValue !== "inbox")
      ? resolvedEpisode
      : undefined);
  const pageValue = Number(params.get("page"));
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const filterValue = params.get("status");
  const status =
    filterValue && filters.includes(filterValue)
      ? (filterValue as LabelRequestStatus | "all")
      : "all";

  const hasConfiguration = configSubtabs.length > 0;
  const hasReplay = Boolean(access?.replay);

  function tabParams(item: CtTab, key = selected, subview?: string) {
    const next = new URLSearchParams({ tab: item });
    if (subview) next.set("subview", subview);
    if (
      key &&
      item !== "configuration" &&
      item !== "setup" &&
      item !== "datasets" &&
      item !== "revisions" &&
      item !== "automation" &&
      item !== "replay" &&
      subview !== "inbox"
    )
      next.set("episode_key", key);
    return next;
  }

  function listParams() {
    const next = tabParams(tab);
    if (tab === "labels" && status !== "all") next.set("status", status);
    if (page > 1) next.set("page", String(page));
    return next;
  }

  const listRoute = {
    episode:
      pillar === "operations" && opsValue !== "inbox" ? selected : episode,
    page,
    setPage: (number: number) => {
      const next = listParams();
      if (number === 1) next.delete("page");
      else next.set("page", String(number));
      setParams(next);
    },
    detailLink: (itemId: string) => {
      const next = listParams();
      if (tab === "windows") next.delete("tab");
      next.set("id", itemId);
      return `?${next}`;
    },
  };

  const pillarTabs = [
    {
      label: t("ui.pillars.overview"),
      isActive: pillar === "overview",
      onClick: () => {
        if (tab !== "overview" || id) setParams(tabParams("overview"));
      },
    },
    {
      label: t("ui.pillars.operations"),
      isActive: pillar === "operations",
      onClick: () => {
        if (pillar !== "operations") setParams(tabParams("windows"));
        else if (id) setParams(listParams());
      },
    },
    ...(hasReplay
      ? [
          {
            label: t("ui.pillars.replay"),
            isActive: pillar === "replay",
            onClick: () => {
              if (tab !== "replay" || id) setParams(tabParams("replay"));
            },
          },
        ]
      : []),
    {
      label: t("ui.pillars.history"),
      isActive: pillar === "history",
      onClick: () => {
        if (tab !== "history" || id) setParams(tabParams("history"));
      },
    },
    {
      label: t("ui.pillars.danger"),
      isActive: pillar === "danger",
      onClick: () => {
        if (tab !== "danger" || id) setParams(tabParams("danger"));
      },
    },
  ];

  const lastEpisodeRef = useRef<string | undefined>(episode);
  useEffect(() => {
    if (episode) lastEpisodeRef.current = episode;
  }, [episode]);
  const showEpisodeSelect =
    !id &&
    episodeKeys.length > 0 &&
    (pillar === "overview" || (pillar === "operations" && opsValue !== "inbox"));
  const episodeValue = selected ?? episodeKeys[0] ?? "";

  function handleSelectEpisode(key: string) {
    if (pillar === "overview") {
      setParams(tabParams("overview", key));
      return;
    }
    const next = tabParams(tab, key);
    if (tab === "labels" && status !== "all") next.set("status", status);
    setParams(next);
  }

  const isWindowDetail = tab === "windows" && Boolean(id);
  const isLabelDetail = tab === "labels" && Boolean(id);
  const isRunDetail = tab === "runs" && Boolean(id);
  const headerTitle = isWindowDetail
    ? t("windows.detailTitle")
    : isLabelDetail
      ? t("labels.detailTitle")
      : isRunDetail
        ? t("runs.detailTitle")
        : t("title");
  const headerDescription = isWindowDetail
    ? t("windows.detailDescription")
    : isLabelDetail
      ? t("labels.detailDescription")
      : isRunDetail
        ? t("runs.detailDescription")
        : t("pageDescription");
  const detailBreadcrumbs =
    isWindowDetail && id
      ? [
          {
            label: t("title"),
            to: `${routes.projectCt(projectId)}?${tabParams("overview")}`,
          },
          ...(params.get("from") === "overview"
            ? [
                {
                  label: t("ui.pillars.overview"),
                  to: `${routes.projectCt(projectId)}?${tabParams("overview")}`,
                },
              ]
            : [
                {
                  label: t(`tabs.${tab}`),
                  to: `${routes.projectCt(projectId)}?${listParams()}`,
                },
              ]),
          { label: id.slice(0, 8) },
        ]
      : undefined;

  return (
    <PageStack fillHeight className="w-full tabular-nums">
      <PageHeader
        title={headerTitle}
        description={headerDescription}
        breadcrumbs={detailBreadcrumbs}
        actions={<ProjectPageSelect />}
        showBack={Boolean(id)}
        onBack={() =>
          setParams(
            params.get("from") === "overview"
              ? tabParams("overview")
              : listParams(),
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTabs bordered tabs={pillarTabs} />
        <div className="flex flex-wrap items-center gap-3">
          {showEpisodeSelect && (
            <Select
              aria-label={t("overview.episode")}
              placeholder={t("overview.episode")}
              className="w-48 sm:w-56"
              size="md"
              value={episodeValue}
              onChange={handleSelectEpisode}
              options={episodeKeys.map((value) => ({
                value,
                label: value.replace(
                  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
                  (uuid) => uuid.slice(0, 8),
                ),
              }))}
            />
          )}
          {hasConfiguration && configurationTab && (
            <Button
              variant="secondary"
              size="md"
              className="shrink-0"
              onClick={() =>
                navigate(
                  routes.projectCtConfigure(
                    projectId,
                    configurationTab as CtConfigTab,
                  ),
                )
              }
            >
              <Settings className="size-4" />
              {overview.data?.configured
                ? t("ui.editConfiguration")
                : t("ui.configureAction")}
            </Button>
          )}
        </div>
      </div>

      {pillar === "operations" && !id && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            value={opsValue}
            onChange={(next) => {
              if (next === "inbox") {
                if (episode) lastEpisodeRef.current = episode;
                setParams(tabParams("labels", undefined, "inbox"));
              } else {
                setParams(
                  tabParams(
                    next,
                    episode ?? lastEpisodeRef.current ?? episodeKeys[0],
                  ),
                );
              }
            }}
            options={[
              { value: "windows", label: t("tabs.windows") },
              { value: "labels", label: t("tabs.labels") },
              { value: "inbox", label: t("inbox.title") },
              { value: "runs", label: t("tabs.runs") },
            ]}
          />
        </div>
      )}

      {isSelfService &&
        (access && tab === "replay" && access.replay ? (
          <Suspense fallback={<Loading className="min-h-64" />}>
            <CtWorkspace
              key={tab}
              projectId={projectId}
              access={access}
              tab={tab}
              candidateEnabled={candidateEnabled}
            />
          </Suspense>
        ) : query.isPending ? (
          <Loading className="min-h-64" />
        ) : query.isError && !unavailable ? (
          denied ? (
            <Placeholder variant="error" title={t("self.denied")} />
          ) : (
            <Placeholder
              variant="error"
              title={t("self.error")}
              onRetry={() => void query.refetch()}
            />
          )
        ) : (
          <Placeholder
            title={t("self.disabled")}
            description={
              access?.blocked_reasons?.replay
                ? t("capability." + access.blocked_reasons.replay)
                : undefined
            }
          />
        ))}

      {tab === "overview" && (
        <CtContent query={overview}>
          {(data) =>
            data.configured ? (
              <Overview
                projectId={projectId}
                data={data}
                canActivateLive={Boolean(access?.live_ct)}
                canAutoCutover={Boolean(access?.automatic_cutover)}
                canLoadRevisions={Boolean(access?.revisions)}
              />
            ) : canCheckReadyBanner &&
              (revisionsQuery.isPending || liveStatusQuery.isPending) ? (
              <Loading className="min-h-64" />
            ) : readyLiveRevision && liveStatusQuery.data ? (
              <LiveCtBanner
                live={liveStatusQuery.data}
                selected={readyLiveRevision}
                revisions={readyLiveRevisions}
                onSelectRevision={setSelectedLiveRevisionId}
                canActivateLive={Boolean(access?.live_ct)}
                canAutoCutover={Boolean(access?.automatic_cutover)}
                busy={liveBusy}
                onActivate={async (revisionId) => {
                  setLiveBusy(true);
                  try {
                    await ctWorkspaceApi.activateLive(projectId, revisionId);
                    await Promise.all([
                      client.invalidateQueries({
                        queryKey: ctQueryKeys.liveStatus(projectId),
                      }),
                      client.invalidateQueries({
                        queryKey: ctQueryKeys.project(projectId),
                      }),
                    ]);
                  } catch (failure) {
                    toast.error(
                      getApiErrorMessage(failure, t("errors.requestFailed")),
                    );
                  } finally {
                    setLiveBusy(false);
                  }
                }}
                onDeactivate={async () => {
                  setLiveBusy(true);
                  try {
                    await ctWorkspaceApi.deactivateLive(projectId);
                    await Promise.all([
                      client.invalidateQueries({
                        queryKey: ctQueryKeys.liveStatus(projectId),
                      }),
                      client.invalidateQueries({
                        queryKey: ctQueryKeys.project(projectId),
                      }),
                    ]);
                  } catch (failure) {
                    toast.error(
                      getApiErrorMessage(failure, t("errors.requestFailed")),
                    );
                  } finally {
                    setLiveBusy(false);
                  }
                }}
              />
            ) : (
              <Placeholder
                className="flex-1"
                title={t("overview.notConfigured")}
                description={t("overview.configure")}
                icon={<RefreshCw className="size-6" />}
                action={
                  configurationTab && (
                    <Button
                      onClick={() =>
                        navigate(
                          routes.projectCtConfigure(
                            projectId,
                            configurationTab as CtConfigTab,
                          ),
                        )
                      }
                    >
                      {t("configuration.open")}
                    </Button>
                  )
                }
              />
            )
          }
        </CtContent>
      )}

      {tab === "windows" &&
        (id ? (
          <EvidenceWindowDetail key={id} projectId={projectId} id={id} />
        ) : (
          <EvidenceWindows projectId={projectId} {...listRoute} />
        ))}

      {tab === "labels" &&
        (id ? (
          <LabelRequestDetails key={id} projectId={projectId} id={id} />
        ) : (
          <LabelRequests
            projectId={projectId}
            {...listRoute}
            view={labelView}
            onViewChange={(nextView) =>
              setParams(
                tabParams(
                  "labels",
                  nextView === "inbox" ? undefined : selected,
                  nextView === "inbox" ? "inbox" : undefined,
                ),
              )
            }
            status={status}
            setStatus={(nextStatus) => {
              const next = tabParams(tab);
              if (nextStatus !== "all") next.set("status", nextStatus);
              setParams(next);
            }}
          />
        ))}

      {tab === "runs" &&
        (id ? (
          <MaintenanceRunDetails key={id} projectId={projectId} id={id} />
        ) : (
          <MaintenanceRuns projectId={projectId} {...listRoute} />
        ))}

      {tab === "history" && (
        <CtHistory
          projectId={projectId}
          canViewRevisions={Boolean(access?.revisions)}
          canViewReplays={Boolean(access?.replay)}
          runsRoute={{
            ...listRoute,
            detailLink: (itemId: string) =>
              `?${new URLSearchParams({ tab: "runs", id: itemId })}`,
          }}
        />
      )}

      {tab === "danger" && (
        <CtDangerZone
          projectId={projectId}
          onDeleted={() => setParams(tabParams("overview"))}
        />
      )}
    </PageStack>
  );
}
