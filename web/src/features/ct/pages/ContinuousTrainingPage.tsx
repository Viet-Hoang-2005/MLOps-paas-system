import { Navigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { routes } from "@/app/router/paths";
import { CtContent } from "@/features/ct/components/CtContent";
import { Configuration } from "@/features/ct/components/Configuration";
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
import { labelRequestStatuses } from "@/features/ct/status";
import type { LabelRequestStatus } from "@/features/ct/types";
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { Loading } from "@/shared/components/feedback/Loading";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Button } from "@/shared/components/ui/Button";

const tabs = [
  "overview",
  "windows",
  "labels",
  "runs",
  "configuration",
] as const;
const filters: readonly string[] = [...labelRequestStatuses, "all"];

export default function ContinuousTrainingPage() {
  const { modelId } = useParams();
  return modelId ? (
    <CtProject key={modelId} projectId={modelId} />
  ) : (
    <SelectProject />
  );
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
    <div className="space-y-6">
      <PageHeader title={t("title")} actions={<ProjectPageSelect />} />
      <Placeholder
        title={t("selectProject.title")}
        description={t("selectProject.description")}
      />
    </div>
  );
}

function CtProject({ projectId }: { projectId: string }) {
  const { t } = useTranslation("ct");
  const [params, setParams] = useSearchParams();
  const tabValue = params.get("tab");
  const id = params.get("id");
  const tab =
    tabs.find((item) => item === tabValue) ??
    (id || params.has("page") ? "windows" : "overview");
  const episode = params.get("episode_key") || undefined;
  const overview = useCtOverview(projectId, episode, tab === "overview");
  const selected =
    episode ??
    (tab === "overview" && overview.data?.configured
      ? overview.data.episode_key
      : undefined);
  const pageValue = Number(params.get("page"));
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const filterValue = params.get("status");
  const status =
    filterValue && filters.includes(filterValue)
      ? (filterValue as LabelRequestStatus | "all")
      : "pending";

  function tabParams(item: typeof tab, key = selected) {
    const next = new URLSearchParams({ tab: item });
    if (key && item !== "configuration") next.set("episode_key", key);
    return next;
  }

  function listParams() {
    const next = tabParams(tab);
    if (tab === "labels" && status !== "pending") next.set("status", status);
    if (page > 1) next.set("page", String(page));
    return next;
  }

  const listRoute = {
    episode,
    page,
    setPage: (number: number) => {
      const next = listParams();
      if (number === 1) next.delete("page");
      else next.set("page", String(number));
      setParams(next);
    },
    detailLink: (id: string) => {
      const next = listParams();
      if (tab === "windows") next.delete("tab");
      next.set("id", id);
      return `?${next}`;
    },
  };

  return (
    <div className="min-w-0 space-y-6 tabular-nums">
      <PageHeader
        title={t("title")}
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
      <PageTabs
        bordered
        tabClassName="max-sm:px-1"
        tabs={tabs.map((item) => ({
          label: t(`tabs.${item}`),
          isActive: tab === item,
          onClick: () => {
            if (item !== tab) setParams(tabParams(item));
            else if (id) setParams(listParams());
          },
        }))}
      />
      {tab === "configuration" && <Configuration projectId={projectId} />}
      {tab === "overview" && (
        <CtContent query={overview}>
          {(data) =>
            data.configured ? (
              <Overview
                projectId={projectId}
                data={data}
                selectEpisode={(key) => setParams(tabParams("overview", key))}
              />
            ) : (
              <Placeholder
                title={t("overview.notConfigured")}
                description={t("overview.configure")}
                action={
                  <Button onClick={() => setParams(tabParams("configuration"))}>
                    {t("configuration.open")}
                  </Button>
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
            status={status}
            setStatus={(status) => {
              const next = tabParams(tab);
              if (status !== "pending") next.set("status", status);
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
    </div>
  );
}
