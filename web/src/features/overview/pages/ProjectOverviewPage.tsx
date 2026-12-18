import { useProjectActions } from "@/features/projects/hooks/useProjectActions";
import { useProjectOverview } from "@/features/overview/hooks/useProjectOverview";
import { ProjectServingAction } from "@/features/overview/components/ProjectServingAction";
import { invalidatePreview } from "@/features/projects/cache";
import { routes } from "@/app/router/paths";
import { RouteFallback } from "@/app/router/RouteFallback";
import { useTheme } from "@/app/theme/useTheme";

import { AttributesOverviewPage } from "@/features/overview/pages/AttributesOverviewPage";
import { CodeOverviewPage } from "@/features/overview/pages/CodeOverviewPage";
import { DataOverviewPage } from "@/features/overview/pages/DataOverviewPage";
import { DeploymentOverviewPage } from "@/features/overview/pages/DeploymentOverviewPage";
import { InformationOverviewPage } from "@/features/overview/pages/InformationOverviewPage";
import { EditMetadataDialog } from "@/features/projects/components/EditMetadataDialog";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";

import { toast } from "@/shared/lib/toastStore";

import { getApiErrorMessage } from "@/shared/api/errors";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card } from "@/shared/components/ui/Card";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Loading } from "@/shared/components/feedback/Loading";
import { ModelStatusBadge } from "@/shared/components/ui/ModelStatusBadge";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { useQueryClient } from "@tanstack/react-query";
import {
  Box,
  Code,
  FileSpreadsheet,
  Home,
  Info,
  PenLine,
  Plus,
  Settings2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";

export default function ProjectOverviewPage() {
  const { modelId } = useParams();
  const { t } = useTranslation("overview");
  const { t: tCommon } = useTranslation("common");
  const { selectedModel, loading: isModelLoading } = useModelSelection();
  const { resolvedTheme } = useTheme();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") || "deployment";
  const {
    project,
    model,
    hasRunning,
    isPreview,
    effectiveVersionId,
    source,
    reference,
    attributes,
    preview,
    previewSourceAsset,
    previewRefAsset,
    previewSource,
    previewReference,
  } = useProjectOverview(modelId, tab);
  const [editMetadataOpen, setEditMetadataOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const { update, remove } = useProjectActions({
    onUpdated: () => setEditMetadataOpen(false),
    afterUpdate: () => toast.success(t("messages.updateSuccess")),
    afterDelete: () => {
      toast.success(t("messages.deleteStarted"));
      navigate("/dashboard/projects");
    },
  });

  if (!modelId) {
    if (isModelLoading) return <RouteFallback />;
    if (selectedModel) {
      return (
        <Navigate
          to={`/dashboard/projects/${selectedModel.id}/overview`}
          replace
        />
      );
    }
    return (
      <div className="flex w-full flex-1 flex-col space-y-6">
        <PageHeader title={t("pageTitle")} actions={<ProjectPageSelect />} />
        <Placeholder
          title={t("pageTitle")}
          description={t("workflow.noProjectOverview")}
          icon={<Home className="h-6 w-6" />}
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
      </div>
    );
  }

  if (project.isError && !model)
    return (
      <div className="flex flex-1 flex-col space-y-6">
        <PageHeader title={t("pageTitle")} actions={<ProjectPageSelect />} />
        <Placeholder
          variant="error"
          description={getApiErrorMessage(project.error, t("workflow.failed"))}
          onRetry={() => void project.refetch()}
        />
      </div>
    );

  if (!model)
    return (
      <div className="flex flex-1 flex-col space-y-6">
        <PageHeader title={t("pageTitle")} actions={<ProjectPageSelect />} />
        <Placeholder>
          <Loading size="lg" text={t("statuses.loading", { ns: "common" })} />
        </Placeholder>
      </div>
    );

  return (
    <div className="flex w-full flex-1 flex-col space-y-6">
      <PageHeader title={t("pageTitle")} actions={<ProjectPageSelect />} />
      <Card as="section" padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-style-page-title text-color-foreground">
                {model.name}
              </h1>
              <ModelStatusBadge
                deletionState={model.deletion_state}
                lifecycleStatus={model.lifecycle_status}
              />
            </div>
            <p className="text-color-muted-foreground">
              {model.description || t("fields.noDescription", { ns: "common" })}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <ProjectServingAction key={model.id} model={model} />
            <Button
              size="icon"
              variant="secondary"
              icon={<PenLine className="h-4 w-4" />}
              onClick={() => setEditMetadataOpen(true)}
              aria-label={t("workflow.editMetadata")}
              title={t("workflow.editMetadata")}
            />
            <Button
              size="icon"
              variant="secondary"
              icon={<Settings2 className="h-4 w-4" />}
              onClick={() => navigate(`/dashboard/projects/${modelId}/edit`)}
              aria-label={t("workflow.editPreview")}
              title={t("workflow.editPreview")}
            />
            <Button
              size="icon"
              variant="danger"
              icon={<Trash2 className="h-4 w-4" />}
              onClick={() => setDeleting(true)}
              aria-label={t("workflow.delete")}
              title={t("workflow.delete")}
            />
          </div>
        </div>
        {model.deletion_state === "delete_failed" && (
          <Callout
            variant="danger"
            description={`${t("workflow.deletionFailed")} ${model.deletion_error ?? ""}`.trim()}
          />
        )}
      </Card>

      <PageTabs
        bordered
        tabs={[
          {
            label: t("workflow.deployment"),
            icon: Box,
            isActive: tab === "deployment",
            onClick: () => setParams({ tab: "deployment" }),
          },
          {
            label: t("workflow.attributes"),
            icon: SlidersHorizontal,
            isActive: tab === "attributes",
            onClick: () => setParams({ tab: "attributes" }),
          },
          {
            label: t("workflow.code"),
            icon: Code,
            isActive: tab === "code",
            onClick: () => setParams({ tab: "code" }),
          },
          {
            label: t("workflow.data"),
            icon: FileSpreadsheet,
            isActive: tab === "data",
            onClick: () => setParams({ tab: "data" }),
          },
          {
            label: t("fields.information", { ns: "common" }),
            icon: Info,
            isActive: tab === "information",
            onClick: () => setParams({ tab: "information" }),
          },
        ]}
      />

      {tab === "deployment" && (
        <DeploymentOverviewPage
          model={model}
          modelId={modelId}
          hasRunning={hasRunning}
          healthUnavailable={project.isError}
        />
      )}

      {tab === "attributes" && (
        <AttributesOverviewPage
          modelId={modelId}
          effectiveVersionId={effectiveVersionId}
          isPreview={isPreview}
          attributes={attributes.data}
          isLoading={attributes.isLoading}
          isError={attributes.isError}
          onRetry={() => attributes.refetch()}
        />
      )}

      {tab === "code" && (
        <CodeOverviewPage
          modelId={modelId}
          effectiveVersionId={effectiveVersionId}
          isPreview={isPreview}
          sourceCodeName={model.source_code?.name}
          source={{
            data: source.data,
            isLoading: source.isLoading,
            isError: source.isError,
          }}
          previewSource={{
            asset: previewSourceAsset,
            data: previewSource.data,
            isLoading:
              preview.isLoading ||
              (Boolean(previewSourceAsset) && previewSource.isLoading),
            isError: previewSource.isError,
          }}
          theme={resolvedTheme}
          onUploadSuccess={async () => {
            if (isPreview) {
              await invalidatePreview(client, modelId);
            } else {
              await project.refetch();
              await source.refetch();
            }
          }}
        />
      )}

      {tab === "data" && (
        <DataOverviewPage
          modelId={modelId}
          effectiveVersionId={effectiveVersionId}
          isPreview={isPreview}
          referenceDataName={model.reference_data?.name}
          reference={{
            data: reference.data,
            sizeBytes: model?.reference_data?.size_bytes,
            isLoading: reference.isLoading,
            isError: reference.isError,
          }}
          previewReference={{
            asset: previewRefAsset,
            data: previewReference.data,
            isLoading:
              preview.isLoading ||
              (Boolean(previewRefAsset) && previewReference.isLoading),
            isError: previewReference.isError,
          }}
          onUploadSuccess={async () => {
            if (isPreview) {
              await invalidatePreview(client, modelId);
            } else {
              await project.refetch();
              await reference.refetch();
            }
          }}
        />
      )}

      {tab === "information" && (
        <InformationOverviewPage
          model={model}
          onUpdateAccessMode={(accessMode) =>
            update.mutate({
              id: modelId,
              payload: {
                name: model.name,
                description: model.description,
                access_mode: accessMode,
              },
            })
          }
        />
      )}

      <ConfirmDialog
        open={deleting}
        title={t("workflow.delete")}
        description={t("workflow.deleteHint")}
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => remove.mutate(modelId)}
        onCancel={() => setDeleting(false)}
      />
      {remove.isError && (
        <Callout
          variant="danger"
          description={getApiErrorMessage(remove.error, t("workflow.failed"))}
        />
      )}
      <EditMetadataDialog
        open={editMetadataOpen}
        onClose={() => setEditMetadataOpen(false)}
        project={{
          name: model.name,
          description: model.description,
          access_mode: model.access_mode,
        }}
        onSave={(payload) => update.mutateAsync({ id: modelId, payload })}
        loading={update.isPending}
        error={update.error}
      />
    </div>
  );
}
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";
