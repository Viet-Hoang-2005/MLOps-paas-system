import { routes } from "@/app/router/paths";
import { ModelPreviewEditor } from "@/features/projects/components/ModelPreviewEditor";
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
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { TextArea } from "@/shared/components/ui/TextArea";
import { cn } from "@/shared/lib/cn";
import { toast } from "@/shared/lib/toastStore";
import {
  AlertTriangle,
  Globe,
  Lock,
  Package,
  Settings2,
  Shield,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

const settingsTabs = ["general", "preview", "access", "danger"] as const;
type SettingsTab = (typeof settingsTabs)[number];

export default function ProjectSettingsPage() {
  const { modelId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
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
      <div className="flex flex-1 flex-col space-y-6">
        <PageHeader title={t("workflow.settings.title")} />
        <Placeholder>
          <Loading size="lg" text={tCommon("statuses.loading")} />
        </Placeholder>
      </div>
    );
  }

  if (projectQuery.isError && !model) {
    return (
      <div className="flex flex-1 flex-col space-y-6">
        <PageHeader title={t("workflow.settings.title")} />
        <Placeholder
          variant="error"
          description={getApiErrorMessage(
            projectQuery.error,
            t("workflow.failed"),
          )}
          onRetry={() => void projectQuery.refetch()}
        />
      </div>
    );
  }

  if (!model) return null;

  const generalDirty =
    name.trim() !== model.name || description !== (model.description ?? "");
  const accessDirty = accessMode !== model.access_mode;

  return (
    <div className="flex w-full flex-1 flex-col space-y-6">
      <PageHeader
        title={t("workflow.settings.title")}
        breadcrumbs={[
          { label: t("workflow.projects"), to: routes.projects },
          { label: model.name, to: routes.projectOverview(modelId) },
          { label: t("workflow.settings.title") },
        ]}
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
            label: t("workflow.settings.accessTab"),
            icon: Shield,
            isActive: tab === "access",
            onClick: () => setParams({ tab: "access" }),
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
        <Card as="section" padding="lg" className="space-y-6">
          <Title
            title={t("workflow.settings.generalTitle")}
            description={t("workflow.settings.generalDesc")}
          />
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim()) return;
              update.mutate({
                id: modelId,
                payload: {
                  name: name.trim(),
                  description,
                  access_mode: model.access_mode,
                },
              });
            }}
          >
            <Input
              label={t("uploadFlow.metadata.name")}
              value={name}
              onChange={(event) => setDraftName(event.target.value)}
              placeholder={t("uploadFlow.metadata.namePlaceholder")}
              required
            />
            <TextArea
              label={tCommon("fields.description")}
              value={description}
              onChange={setDraftDescription}
              placeholder={t("uploadFlow.metadata.descriptionPlaceholder")}
              rows={4}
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
            <div className="flex justify-end">
              <Button
                type="submit"
                size="md"
                loading={update.isPending}
                disabled={!name.trim() || !generalDirty || update.isPending}
              >
                {t("workflow.settings.saveChanges")}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {tab === "preview" && <ModelPreviewEditor modelId={modelId} />}

      {tab === "access" && (
        <Card as="section" padding="lg" className="space-y-6">
          <Title
            title={t("workflow.settings.accessTitle")}
            description={t("workflow.settings.accessDesc")}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {(
              [
                {
                  mode: "private" as const,
                  icon: Lock,
                  title: t("access.privateTitle"),
                  desc: t("access.privateDescription"),
                },
                {
                  mode: "public" as const,
                  icon: Globe,
                  title: t("access.publicTitle"),
                  desc: t("access.publicDescription"),
                },
              ] as const
            ).map(({ mode, icon: Icon, title, desc }) => {
              const selected = accessMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDraftAccessMode(mode)}
                  className={cn(
                    "flex flex-col items-start gap-2 rounded-surface border p-4 text-left transition-colors",
                    selected
                      ? "border-primary bg-info-subtle"
                      : "border-border bg-surface hover:bg-muted",
                  )}
                >
                  <div className="flex items-center gap-2 text-style-body-strong text-color-foreground">
                    <Icon className="h-4 w-4" />
                    <span>{title}</span>
                  </div>
                  <p className="text-style-caption text-color-muted-foreground">
                    {desc}
                  </p>
                </button>
              );
            })}
          </div>
          {update.isError && (
            <Callout
              variant="danger"
              description={getApiErrorMessage(
                update.error,
                t("workflow.failed"),
              )}
            />
          )}
          <div className="flex justify-end">
            <Button
              type="button"
              size="md"
              loading={update.isPending}
              disabled={!accessDirty || update.isPending}
              onClick={() =>
                update.mutate({
                  id: modelId,
                  payload: {
                    name: model.name,
                    description: model.description,
                    access_mode: accessMode,
                  },
                })
              }
            >
              {t("workflow.settings.saveAccess")}
            </Button>
          </div>
        </Card>
      )}

      {tab === "danger" && (
        <div className="space-y-4">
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
        </div>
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
    </div>
  );
}
