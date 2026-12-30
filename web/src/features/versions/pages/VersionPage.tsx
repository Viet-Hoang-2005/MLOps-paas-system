import { useDeleteVersion } from "@/features/versions/hooks/useVersionActions";
import { RouteFallback } from "@/app/router/RouteFallback";

import { useVersion } from "@/features/versions/hooks/useVersion";
import {
  versionParams,
  normalizeVersionTab,
} from "@/features/versions/versionState";

import { VersionLineage } from "@/features/versions/components/VersionLineage";
import { hasCandidateBranch } from "@/features/versions/versionLineageLayout";
import { InformationVersionPage } from "@/features/versions/pages/InformationVersionPage";
import { MonitoringVersionPage } from "@/features/versions/pages/MonitoringVersionPage";
import { AttributesVersionPage } from "@/features/versions/pages/AttributesVersionPage";
import { CodeVersionPage } from "@/features/versions/pages/CodeVersionPage";
import { DataVersionPage } from "@/features/versions/pages/DataVersionPage";
import { DeploymentsVersionPage } from "@/features/versions/pages/DeploymentsVersionPage";
import { ComparisonVersionDialog } from "@/features/versions/components/ComparisonVersionDialog";
import {
  buildDeploymentPath,
  runDeploymentPath,
} from "@/features/deployments/navigation";
import { routes } from "@/app/router/paths";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card } from "@/shared/components/ui/Card";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Loading } from "@/shared/components/feedback/Loading";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { PageTabs } from "@/shared/components/layout/PageTabs";

import {
  Activity,
  Box,
  Code,
  FileSpreadsheet,
  GitBranch,
  GitCompare,
  Info,
  SlidersHorizontal,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import { useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";

export default function VersionPage() {
  const { modelId } = useParams();
  const { t } = useTranslation("versions");
  const { t: tCommon } = useTranslation("common");
  const { selectedModel, loading } = useModelSelection();
  const navigate = useNavigate();

  if (modelId) return <VersionWorkspace key={modelId} projectId={modelId} />;
  if (loading) return <RouteFallback />;
  if (selectedModel)
    return (
      <Navigate
        to={`/dashboard/projects/${selectedModel.id}/versions`}
        replace
      />
    );
  return (
    <PageStack fillHeight className="w-full">
      <PageHeader
        title={t("workspace.title")}
        description={t("workspace.description")}
        actions={<ProjectPageSelect />}
      />
      <Placeholder
        title={t("workspace.title")}
        description={t("workspace.noProject")}
        icon={<GitBranch className="h-6 w-6" />}
        additional={tCommon("modelSelector.empty")}
        action={
          <Button
            size="md"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => navigate(routes.newProject)}
          >
            {tCommon("actions.newProject")}
          </Button>
        }
      />
    </PageStack>
  );
}

function VersionWorkspace({ projectId }: { projectId: string }) {
  const { t } = useTranslation("versions");
  const { t: tCommon } = useTranslation("common");
  const [params, setParams] = useSearchParams();
  const [compare, setCompare] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const compareButton = useRef<HTMLButtonElement | null>(null);
  const navigate = useNavigate();

  const state = useVersion(projectId, params.get("versionId"), (removed) => {
    if (removed.includes(params.get("versionId") ?? "")) {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete("versionId");
          return next;
        },
        { replace: true },
      );
    }
  });
  const tab = normalizeVersionTab(params.get("tab"));
  const version = state.version;
  const deleteMutation = useDeleteVersion(projectId, () =>
    setConfirmDelete(false),
  );

  const loadFailed = Boolean(state.error);
  const blocked = loadFailed && (!state.versions.data || !state.project.data);
  const staleRefresh = loadFailed && !blocked;

  const select = (id: string) => {
    setCompare(false);
    setParams((previous) => versionParams(previous, { versionId: id }));
  };

  const changeTab = (value: string) =>
    setParams((previous) =>
      versionParams(previous, { tab: value, versionId: state.selected?.id }),
    );

  if (state.loading) {
    return (
      <PageStack fillHeight className="w-full">
        <PageHeader
          title={t("workspace.title")}
          description={t("workspace.description")}
          actions={<ProjectPageSelect />}
        />
        <Placeholder>
          <Loading size="lg" text={t("workspace.loading")} />
        </Placeholder>
      </PageStack>
    );
  }

  if (blocked) {
    return (
      <PageStack fillHeight className="w-full">
        <PageHeader
          title={t("workspace.title")}
          description={t("workspace.description")}
          actions={<ProjectPageSelect />}
        />
        <Placeholder
          variant="error"
          description={getApiErrorMessage(
            state.error,
            t("workspace.loadFailed"),
          )}
          onRetry={() => void state.refresh()}
        />
      </PageStack>
    );
  }

  if ((state.versions.data?.length ?? 0) === 0) {
    return (
      <PageStack fillHeight className="w-full">
        <PageHeader
          title={t("workspace.title")}
          description={t("workspace.description")}
          actions={<ProjectPageSelect />}
        />
        <Placeholder
          title={t("workspace.title")}
          description={t("workspace.empty")}
          icon={<GitBranch className="h-6 w-6" />}
          action={
            <Button
              size="md"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => navigate(buildDeploymentPath({ projectId }))}
            >
              {t("workspace.buildAndRegister")}
            </Button>
          }
        />
      </PageStack>
    );
  }

  return (
    <PageStack
      fillHeight
      className="h-[calc(100vh-7.5rem)] max-h-[calc(100vh-7.5rem)] w-full overflow-hidden"
    >
      <div className="shrink-0">
        <PageHeader
          title={t("workspace.title")}
          description={t("workspace.description")}
          actions={<ProjectPageSelect />}
        />
      </div>

      <div className="flex flex-col lg:flex-row items-stretch gap-6 flex-1 min-h-0 overflow-hidden">
        {/* Main Content Area */}
        <div className="flex-1 min-w-0 flex flex-col min-h-0 gap-6 w-full">
          {staleRefresh && (
            <div className="shrink-0">
              <Callout
                variant="danger"
                role="alert"
                description={`${t("workspace.staleData")} ${getApiErrorMessage(state.error, t("workspace.loadFailed"))}`}
                action={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void state.refresh()}
                  >
                    {t("actions.retry", { ns: "common" })}
                  </Button>
                }
              />
            </div>
          )}

          {!state.selected ? (
            <Placeholder
              variant="error"
              description={t("workspace.notFound")}
            />
          ) : state.selected.deletion_requested ? (
            <Placeholder>
              <Loading
                size="md"
                text={t("workspace.deletingVersion", {
                  version: state.selected.version,
                })}
              />
            </Placeholder>
          ) : state.detail.error && !version ? (
            <Placeholder
              variant="error"
              description={getApiErrorMessage(
                state.detail.error,
                t("workspace.loadFailed"),
              )}
              onRetry={() => void state.detail.refetch()}
            />
          ) : !version ? (
            <Placeholder>
              <Loading size="lg" text={t("workspace.loading")} />
            </Placeholder>
          ) : (
            <>
              <Card
                as="section"
                padding="lg"
                className="flex shrink-0 flex-col gap-section shadow-control"
              >
                <div className="flex flex-wrap items-start justify-between gap-section">
                  <div className="flex min-w-0 flex-1 flex-col gap-inline">
                    <h1 className="text-style-page-title text-color-foreground">
                      {state.project.data?.name}
                    </h1>
                    <p className="text-color-muted-foreground">
                      {state.project.data?.description ||
                        t("fields.noDescription", { ns: "common" })}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      size="md"
                      variant="primary"
                      icon={<Play className="h-4 w-4" />}
                      disabled={
                        !state.deployableBuild || Boolean(state.builds.error)
                      }
                      onClick={() =>
                        state.deployableBuild &&
                        navigate(
                          runDeploymentPath(
                            projectId,
                            state.deployableBuild.id,
                          ),
                        )
                      }
                    >
                      {t("workspace.openDeployment")}
                    </Button>
                    <Button
                      size="icon"
                      variant="secondary"
                      icon={<GitCompare className="h-4 w-4" />}
                      aria-label={t("workspace.compare")}
                      title={t("workspace.compare")}
                      disabled={(state.versions.data?.length ?? 0) < 2}
                      onClick={(event) => {
                        compareButton.current = event.currentTarget;
                        setCompare(true);
                      }}
                    />
                    <Button
                      size="icon"
                      variant="danger"
                      icon={<Trash2 className="h-4 w-4" />}
                      aria-label={t("workspace.deleteVersion")}
                      title={t("workspace.deleteVersion")}
                      disabled={deleteMutation.isPending}
                      onClick={() => setConfirmDelete(true)}
                    />
                  </div>
                </div>

                {state.builds.error && (
                  <Callout
                    variant="danger"
                    description={getApiErrorMessage(
                      state.builds.error,
                      t("workspace.loadFailed"),
                    )}
                  />
                )}
                {!state.builds.isLoading && !state.deployableBuild && (
                  <p className="text-style-caption text-color-muted-foreground">
                    {t("workspace.deploymentUnavailable")}
                  </p>
                )}
              </Card>

              <Card
                as="section"
                className="flex min-h-0 flex-1 flex-col overflow-hidden shadow-control"
              >
                {/* Page Tabs Header */}
                <div className="border-b border-border px-6 pt-2 shrink-0 bg-surface">
                  <PageTabs
                    tabs={[
                      {
                        label: t("fields.information", { ns: "common" }),
                        icon: Info,
                        isActive: tab === "information",
                        onClick: () => changeTab("information"),
                      },
                      {
                        label: t("workspace.monitoring"),
                        icon: Activity,
                        isActive: tab === "monitoring",
                        onClick: () => changeTab("monitoring"),
                      },
                      {
                        label: t("workspace.attributes"),
                        icon: SlidersHorizontal,
                        isActive: tab === "attributes",
                        onClick: () => changeTab("attributes"),
                      },
                      {
                        label: t("workspace.code"),
                        icon: Code,
                        isActive: tab === "code",
                        onClick: () => changeTab("code"),
                      },
                      {
                        label: t("workspace.data"),
                        icon: FileSpreadsheet,
                        isActive: tab === "data",
                        onClick: () => changeTab("data"),
                      },
                      {
                        label: t("workspace.deployments"),
                        icon: Box,
                        isActive: tab === "deployments",
                        onClick: () => changeTab("deployments"),
                      },
                    ]}
                  />
                </div>

                {/* Tab Contents with separate scrollbar */}
                <div
                  key={tab}
                  className="flex-1 min-h-0 overflow-y-auto p-6 custom-scrollbar overscroll-contain flex flex-col"
                >
                  {tab === "information" && (
                    <InformationVersionPage
                      version={version}
                      build={state.build}
                      runningId={state.runningId}
                    />
                  )}
                  {tab === "monitoring" && (
                    <MonitoringVersionPage
                      projectId={projectId}
                      versionId={version.id}
                    />
                  )}
                  {tab === "attributes" && (
                    <AttributesVersionPage
                      projectId={projectId}
                      version={version}
                    />
                  )}
                  {tab === "code" && (
                    <CodeVersionPage
                      projectId={projectId}
                      version={version}
                    />
                  )}
                  {tab === "data" && (
                    <DataVersionPage
                      projectId={projectId}
                      version={version}
                    />
                  )}
                  {tab === "deployments" && (
                    <DeploymentsVersionPage
                      projectId={projectId}
                      versionId={version.id}
                    />
                  )}
                </div>
              </Card>
            </>
          )}
        </div>

        {!state.loading &&
          !blocked &&
          (state.versions.data?.length ?? 0) > 0 && (
            <Card
              as="aside"
              className={`custom-scrollbar flex w-full shrink-0 flex-col items-center self-stretch overflow-x-auto overscroll-contain px-2 py-5 shadow-control lg:overflow-y-auto ${
                hasCandidateBranch(state.versions.data ?? [])
                  ? "lg:w-32"
                  : "lg:w-20"
              }`}
            >
              <VersionLineage
                versions={state.versions.data!}
                selectedId={state.selected?.id}
                runningId={state.runningId}
                projectStatus={state.project.data?.lifecycle_status}
                onSelect={select}
                orientation="vertical"
              />
            </Card>
          )}
      </div>

      {compare && version && !state.selected?.deletion_requested && (
        <ComparisonVersionDialog
          key={version.id}
          projectId={projectId}
          versions={state.versions.data ?? []}
          selectedId={version.id}
          onClose={() => setCompare(false)}
          restoreFocus={() => compareButton.current?.focus()}
        />
      )}

      {version && !state.selected?.deletion_requested && (
        <ConfirmDialog
          open={confirmDelete}
          tone="danger"
          title={t("workspace.deleteVersionTitle", {
            version: version.version,
          })}
          description={
            <div className="flex flex-col gap-group">
              <p>{t("workspace.deleteVersionDescription")}</p>
              {version.id === state.runningId && (
                <p className="font-medium text-color-danger">
                  {t("workspace.deleteVersionRunningWarning")}
                </p>
              )}
            </div>
          }
          confirmText={t("workspace.deleteVersion")}
          cancelText={tCommon("actions.cancel")}
          loading={deleteMutation.isPending}
          onConfirm={() => deleteMutation.mutate(version)}
          onCancel={() => {
            if (!deleteMutation.isPending) setConfirmDelete(false);
          }}
        />
      )}
    </PageStack>
  );
}
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";
