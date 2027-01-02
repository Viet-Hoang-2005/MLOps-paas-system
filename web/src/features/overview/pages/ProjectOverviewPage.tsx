import { routes } from "@/app/router/paths";
import { useTheme } from "@/app/theme/useTheme";
import { ModelPredictionsTesting } from "@/features/overview/components/ModelPredictionsTesting";
import { ProjectServingAction } from "@/features/overview/components/ProjectServingAction";
import { useProjectOverview } from "@/features/overview/hooks/useProjectOverview";
import { AttributesOverview } from "@/features/overview/components/AttributesOverview";
import { CodeOverview } from "@/features/overview/components/CodeOverview";
import { DataOverview } from "@/features/overview/components/DataOverview";
import { DeploymentOverview } from "@/features/overview/components/DeploymentOverview";
import { InformationOverview } from "@/features/overview/components/InformationOverview";
import { invalidatePreview } from "@/features/projects/cache";
import { EditMetadataDialog } from "@/features/projects/components/EditMetadataDialog";
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";
import { useProjectActions } from "@/features/projects/hooks/useProjectActions";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { ModelStatusBadge } from "@/shared/components/ui/ModelStatusBadge";
import { toast } from "@/shared/lib/toastStore";
import { useQueryClient } from "@tanstack/react-query";
import {
  Box,
  Code,
  FileSpreadsheet,
  FlaskConical,
  Info,
  PenLine,
  Settings2,
  SlidersHorizontal,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router-dom";

const overviewTabs = [
  "deployment",
  "test",
  "attributes",
  "code",
  "data",
  "information",
] as const;
type OverviewTab = (typeof overviewTabs)[number];

export default function ProjectOverviewPage() {
  const { modelId = "" } = useParams();
  const { t } = useTranslation("overview");
  const { t: tCommon } = useTranslation("common");
  const { resolvedTheme } = useTheme();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const tab: OverviewTab =
    overviewTabs.find((item) => item === rawTab) ?? "deployment";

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

  const [editInfoOpen, setEditInfoOpen] = useState(false);

  const { update } = useProjectActions({
    onUpdated: () => setEditInfoOpen(false),
    afterUpdate: () => toast.success(t("messages.updateSuccess")),
  });

  if (project.isError && !model) {
    return (
      <PageStack fillHeight>
        <PageHeader
        title={t("pageTitle")}
        description={t("pageDescription")}
        actions={<ProjectPageSelect />}
      />
        <Placeholder
          variant="error"
          description={getApiErrorMessage(project.error, t("workflow.failed"))}
          onRetry={() => void project.refetch()}
        />
      </PageStack>
    );
  }

  if (!model) {
    return (
      <PageStack fillHeight>
        <PageHeader
        title={t("pageTitle")}
        description={t("pageDescription")}
        actions={<ProjectPageSelect />}
      />
        <Placeholder>
          <Loading size="lg" text={tCommon("statuses.loading")} />
        </Placeholder>
      </PageStack>
    );
  }

  return (
    <PageStack fillHeight className="w-full">
      <PageHeader
        title={t("pageTitle")}
        description={t("pageDescription")}
        actions={<ProjectPageSelect />}
      />

      <Card as="section" padding="lg" className="flex flex-col gap-section">
        <div className="flex flex-wrap items-start justify-between gap-section">
          <div className="flex min-w-0 flex-1 flex-col gap-inline">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-style-page-title text-color-foreground">
                {model.name}
              </h2>
              <ResourceId value={model.id} maxLength={8} />
              <ModelStatusBadge
                deletionState={model.deletion_state}
                lifecycleStatus={model.lifecycle_status}
              />
            </div>
            <p className="text-color-muted-foreground">
              {model.description || tCommon("fields.noDescription")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ProjectServingAction key={model.id} model={model} />
            <Button
              size="icon"
              variant="secondary"
              icon={<PenLine className="h-4 w-4" />}
              onClick={() => setEditInfoOpen(true)}
              aria-label={t("workflow.editProjectInfo")}
              title={t("workflow.editProjectInfo")}
            />
            <Button
              size="icon"
              variant="secondary"
              asChild
              icon={<Settings2 className="h-4 w-4" />}
            >
              <Link
                to={routes.projectEditings(modelId)}
                state={{ from: "overview" }}
              />
            </Button>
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
            label: t("workflow.tabs.test"),
            icon: FlaskConical,
            isActive: tab === "test",
            onClick: () => setParams({ tab: "test" }),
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
        <DeploymentOverview
          model={model}
          modelId={modelId}
          hasRunning={hasRunning}
          healthUnavailable={project.isError}
        />
      )}

      {tab === "test" &&
        (hasRunning ? (
          <ModelPredictionsTesting
            key={model.active_endpoint?.id ?? model.id}
            model={model}
          />
        ) : (
          <Placeholder
            icon={<FlaskConical className="h-6 w-6" />}
            title={t("workflow.tabs.test")}
            description={t("workflow.noTestRunning")}
          />
        ))}

      {tab === "attributes" && (
        <AttributesOverview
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
        <CodeOverview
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
        <DataOverview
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
        <InformationOverview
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

      <EditMetadataDialog
        open={editInfoOpen}
        onClose={() => setEditInfoOpen(false)}
        project={{
          name: model.name,
          description: model.description,
          access_mode: model.access_mode,
        }}
        onSave={(payload) => update.mutateAsync({ id: model.id, payload })}
        loading={update.isPending}
        error={update.error}
      />
    </PageStack>
  );
}
