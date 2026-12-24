import { routes } from "@/app/router/paths";
import { ModelMetadataFields } from "@/features/projects/components/ModelMetadataFields";
import { ModelPreviewEditor } from "@/features/projects/components/ModelPreviewEditor";
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";
import { useModelProject } from "@/features/projects/hooks/useModelProject";
import { useProjectActions } from "@/features/projects/hooks/useProjectActions";
import type { ModelAccessMode } from "@/features/projects/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { DangerZone } from "@/shared/components/layout/DangerZone";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Stack } from "@/shared/components/layout/Stack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { toast } from "@/shared/lib/toastStore";
import { AlertTriangle, Package, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";

const settingsTabs = ["general", "preview", "danger"] as const;
type SettingsTab = (typeof settingsTabs)[number];

export default function ProjectEditingPage() {
  const { modelId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const openedFromAnotherPage = Boolean(
    (location.state as { from?: string } | null)?.from,
  );
  const { t } = useTranslation("projects");
  const { t: tCommon } = useTranslation("common");

  const projectQuery = useModelProject(modelId);
  const model = projectQuery.data;

  const rawTab = params.get("tab");
  const tab: SettingsTab =
    settingsTabs.find((item) => item === rawTab) ?? "general";

  const [draftName, setDraftName] = useState<string | null>(null);
  const [draftDescription, setDraftDescription] = useState<string | null>(null);
  const [draftAccessMode, setDraftAccessMode] =
    useState<ModelAccessMode | null>(null);
  const [confirmPublic, setConfirmPublic] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const name = draftName ?? model?.name ?? "";
  const description = draftDescription ?? model?.description ?? "";
  const accessMode = draftAccessMode ?? model?.access_mode ?? "private";

  const { update, remove } = useProjectActions({
    afterUpdate: () => {
      setDraftName(null);
      setDraftDescription(null);
      setDraftAccessMode(null);
      toast.success(t("messages.updateSuccess"));
    },
    afterDelete: () => {
      setDeleteOpen(false);
      navigate(routes.projects);
    },
  });

  if (projectQuery.isLoading && !model) {
    return (
      <PageStack fillHeight>
        <PageHeader
          title={t("workflow.settings.title")}
          description={t("editingDescription")}
          actions={<ProjectPageSelect />}
        />
        <Placeholder>
          <Loading size="lg" text={tCommon("statuses.loading")} />
        </Placeholder>
      </PageStack>
    );
  }

  if (projectQuery.isError && !model) {
    return (
      <PageStack fillHeight>
        <PageHeader
          title={t("workflow.settings.title")}
          description={t("editingDescription")}
          actions={<ProjectPageSelect />}
        />
        <Placeholder
          variant="error"
          description={getApiErrorMessage(
            projectQuery.error,
            t("workflow.failed"),
          )}
          onRetry={() => void projectQuery.refetch()}
        />
      </PageStack>
    );
  }

  if (!model) return null;

  const infoDirty =
    name.trim() !== model.name ||
    description !== (model.description ?? "") ||
    accessMode !== model.access_mode;

  const saveInfo = () => {
    update.mutate({
      id: modelId,
      payload: { name: name.trim(), description, access_mode: accessMode },
    });
  };

  const handleCancelInfo = () => {
    setDraftName(null);
    setDraftDescription(null);
    setDraftAccessMode(null);
  };

  return (
    <PageStack fillHeight className="w-full">
      <PageHeader
        title={t("workflow.settings.title")}
        description={t("editingDescription")}
        actions={<ProjectPageSelect />}
        breadcrumbs={
          openedFromAnotherPage
            ? [
                { label: t("workflow.projects"), to: routes.projects },
                { label: model.name, to: routes.projectOverview(modelId) },
                { label: t("workflow.settings.title") },
              ]
            : undefined
        }
      />

      <PageTabs
        bordered
        tabs={[
          {
            label: t("workflow.settings.generalTab"),
            icon: Settings2,
            isActive: tab === "general",
            onClick: () => setParams({ tab: "general" }),
          },
          {
            label: t("workflow.settings.previewTab"),
            icon: Package,
            isActive: tab === "preview",
            onClick: () => setParams({ tab: "preview" }),
          },
          {
            label: t("workflow.settings.dangerTab"),
            icon: AlertTriangle,
            isActive: tab === "danger",
            onClick: () => setParams({ tab: "danger" }),
          },
        ]}
      />

      {tab === "general" && (
        <form
          className="flex flex-col gap-page"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            if (model.access_mode === "private" && accessMode === "public") {
              setConfirmPublic(true);
              return;
            }
            saveInfo();
          }}
        >
          <Card as="section" padding="lg" className="flex flex-col gap-section">
            <ModelMetadataFields
              form={{
                name,
                description,
                access_mode: accessMode,
                source_code_file: null,
                reference_data_file: null,
              }}
              project={model}
              setField={(field, value) => {
                if (field === "name") setDraftName(value as string);
                else if (field === "description")
                  setDraftDescription(value as string);
                else if (field === "access_mode")
                  setDraftAccessMode(value as ModelAccessMode);
              }}
            />
            {update.isError && (
              <Callout
                variant="danger"
                description={getApiErrorMessage(
                  update.error,
                  t("workflow.failed"),
                )}
              />
            )}
          </Card>

          <div className="grid grid-cols-2 gap-4">
            <Button
              type="button"
              variant="secondary"
              size="md"
              fullWidth
              disabled={!infoDirty || update.isPending}
              onClick={handleCancelInfo}
            >
              {tCommon("actions.cancel")}
            </Button>
            <Button
              type="submit"
              size="md"
              fullWidth
              loading={update.isPending}
              disabled={!name.trim() || !infoDirty || update.isPending}
            >
              {t("workflow.settings.saveChanges")}
            </Button>
          </div>
        </form>
      )}

      {confirmPublic && (
        <ConfirmDialog
          open
          title={t("publicEndpoint.title")}
          description={t("publicEndpoint.description")}
          onCancel={() => setConfirmPublic(false)}
          onConfirm={() => {
            setConfirmPublic(false);
            saveInfo();
          }}
        />
      )}

      {tab === "preview" && <ModelPreviewEditor modelId={modelId} />}

      {tab === "danger" && (
        <Stack>
          {model.deletion_state === "delete_failed" && (
            <Callout
              variant="danger"
              title={t("workflow.delete_failed")}
              description={model.deletion_error || undefined}
            />
          )}
          <DangerZone
            title={t("workflow.settings.dangerTitle")}
            description={t("workflow.settings.dangerDesc")}
            action={
              <Button
                type="button"
                variant="danger"
                size="md"
                icon={<Trash2 className="h-4 w-4" />}
                loading={remove.isPending}
                disabled={model.deletion_state === "deleting"}
                onClick={() => setDeleteOpen(true)}
              >
                {model.deletion_state === "delete_failed"
                  ? t("workflow.settings.retryDelete")
                  : t("workflow.delete")}
              </Button>
            }
          />
          {remove.isError && (
            <Callout
              variant="danger"
              description={getApiErrorMessage(
                remove.error,
                t("workflow.failed"),
              )}
            />
          )}
        </Stack>
      )}

      <ConfirmDialog
        open={deleteOpen}
        title={t("workflow.delete")}
        description={t("workflow.deleteHint")}
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => remove.mutate(modelId)}
        onCancel={() => setDeleteOpen(false)}
      />
    </PageStack>
  );
}
