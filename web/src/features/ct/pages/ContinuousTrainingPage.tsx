import { Navigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { routes } from "@/app/router/paths";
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

const tabs = ["windows", "labels", "runs"] as const;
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
  const tab = tabs.find((item) => item === tabValue) ?? "windows";
  const id = params.get("id");
  const pageValue = Number(params.get("page"));
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const filterValue = params.get("status");
  const status =
    filterValue && filters.includes(filterValue)
      ? (filterValue as LabelRequestStatus | "all")
      : "pending";

  function listParams() {
    const next = new URLSearchParams();
    if (tab !== "windows") next.set("tab", tab);
    if (tab === "labels" && status !== "pending") next.set("status", status);
    if (page > 1) next.set("page", String(page));
    return next;
  }

  const listRoute = {
    page,
    setPage: (number: number) => {
      const next = listParams();
      if (number === 1) next.delete("page");
      else next.set("page", String(number));
      setParams(next);
    },
    detailLink: (id: string) => {
      const next = listParams();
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
        onBack={() => setParams(listParams())}
      />
      <PageTabs
        bordered
        tabClassName="max-sm:px-1"
        tabs={tabs.map((item) => ({
          label: t(`tabs.${item}`),
          isActive: tab === item,
          onClick: () => {
            if (item !== tab || id)
              setParams(item === "windows" ? {} : { tab: item });
          },
        }))}
      />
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
            setStatus={(next) =>
              setParams(next === "pending" ? { tab } : { tab, status: next })
            }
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
