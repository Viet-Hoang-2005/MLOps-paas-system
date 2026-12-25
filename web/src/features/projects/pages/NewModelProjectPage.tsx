import { routes } from "@/app/router/paths";
import { buildDeploymentPath } from "@/features/deployments/navigation";
import { CodeDataFields } from "@/features/projects/components/CodeDataFields";
import { ModelArtifactFields } from "@/features/projects/components/ModelArtifactFields";
import { ModelMetadataFields } from "@/features/projects/components/ModelMetadataFields";
import { useSavePreview } from "@/features/projects/hooks/usePreviewActions";
import type { ModelBuildFormValues } from "@/features/projects/previewTypes";
import { getApiErrorMessage } from "@/shared/api/errors";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import {
  StepLine,
  type StepLineStep,
} from "@/shared/components/feedback/StepLine";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Divider } from "@/shared/components/ui/Divider";
import { formatBytes } from "@/shared/i18n/formatters";
import { toast } from "@/shared/lib/toastStore";
import {
  Box,
  BrainCircuit,
  CheckCircle2,
  ClipboardCheck,
  FileCode2,
  FileText,
  Package,
  UploadCloud,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker, useNavigate } from "react-router-dom";

const emptyForm: ModelBuildFormValues = {
  name: "",
  description: "",
  access_mode: "private",
  flavor: "sklearn",
  artifact_format: "raw",
  requirements_text: "",
  source_artifact: null,
  source_code_file: null,
  reference_data_file: null,
};

type WizardStepId = "info" | "artifacts" | "serving" | "review";

export default function NewModelProjectPage() {
  const { t } = useTranslation("projects");
  const { t: tCommon } = useTranslation("common");
  const navigate = useNavigate();

  const [mode, setMode] = useState<"choose" | "upload">("choose");
  const [step, setStep] = useState<WizardStepId>("info");
  const [createdProjectId, setCreatedProjectId] = useState<string | null>(null);
  const [form, setForm] = useState<ModelBuildFormValues>(emptyForm);
  const [dirty, setDirty] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isIndeterminate, setIsIndeterminate] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState("");
  const allowExit = useRef(false);

  const getFileKindLabel = (kind: string, filename?: string) => {
    let baseLabel = t("workflow.uploadingFile");
    if (kind === "source_artifact") {
      baseLabel = t("workflow.uploadingArtifact");
    } else if (kind === "source_code") {
      baseLabel = t("workflow.uploadingCode");
    } else if (kind === "reference_data") {
      baseLabel = t("workflow.uploadingData");
    }
    return filename ? `${baseLabel} (${filename})` : baseLabel;
  };

  const hasTransformer = Boolean(form.transformer_file);
  const hasInputSchema = Boolean(form.input_schema_file);
  const missingTransformerSchema =
    form.artifact_format === "raw" && hasTransformer && !hasInputSchema;
  const infoValid = Boolean(form.name.trim());
  const artifactsValid =
    Boolean(form.source_artifact) && !missingTransformerSchema;

  const blocker = useBlocker(
    () => dirty && !allowExit.current && !createdProjectId,
  );
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty && !allowExit.current && !createdProjectId) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [createdProjectId, dirty]);

  const setField = (key: string, value: unknown) => {
    setForm((current) => ({ ...current, [key]: value }));
    setDirty(true);
  };

  const selectedFiles = useMemo(() => {
    const candidates: Array<{ label: string; file?: File | null }> = [
      { label: t("uploadFlow.build.artifactTitle"), file: form.source_artifact },
      { label: t("uploadFlow.build.transformer"), file: form.transformer_file },
      {
        label: t("uploadFlow.build.attachments.inputSchema"),
        file: form.input_schema_file,
      },
      {
        label: t("uploadFlow.build.attachments.labelMapping"),
        file: form.label_mapping_file,
      },
      { label: t("uploadFlow.build.calibration"), file: form.calibration_file },
      {
        label: t("uploadFlow.build.attachments.metrics"),
        file: form.metrics_file,
      },
      {
        label: t("uploadFlow.build.attachments.params"),
        file: form.params_file,
      },
      {
        label: t("uploadFlow.build.attachments.insights"),
        file: form.model_insights_file,
      },
      {
        label: t("uploadFlow.build.attachments.featureImportance"),
        file: form.feature_importance_file,
      },
      {
        label: t("uploadFlow.metadata.sourceCode"),
        file: form.source_code_file,
      },
      {
        label: t("uploadFlow.metadata.referenceData"),
        file: form.reference_data_file,
      },
    ];
    return candidates.filter((item): item is { label: string; file: File } =>
      Boolean(item.file),
    );
  }, [form, t]);

  const save = useSavePreview(
    form,
    undefined,
    {
      onStart: (first) => {
        setIsIndeterminate(!first);
        if (first) {
          setUploadProgress(0);
          setUploadStatusText(getFileKindLabel(first.kind, first.file.name));
        } else setUploadStatusText(t("workflow.validatingAndSaving"));
      },
      onProgress: (percent, kind, filename) => {
        setUploadProgress(percent);
        setUploadStatusText(
          percent >= 99
            ? t("workflow.validatingAndSaving")
            : getFileKindLabel(kind, filename),
        );
      },
      onComplete: () => {
        setUploadProgress(100);
        setUploadStatusText(t("workflow.validatingAndSaving"));
      },
    },
    {
      onSaved: () => {
        allowExit.current = true;
        setDirty(false);
      },
      afterRefresh: (id) => {
        toast.success(t("messages.createSuccess"));
        setCreatedProjectId(id);
      },
    },
  );

  const breadcrumbs = [
    { label: t("workflow.projects"), to: routes.projects },
    { label: t("workflow.newProject") },
  ];

  if (createdProjectId) {
    return (
      <PageStack>
        <PageHeader
          title={t("workflow.newProject")}
          description={t("workflow.newProjectDescription")}
          breadcrumbs={breadcrumbs}
        />
        <Placeholder
          icon={<CheckCircle2 className="h-8 w-8 text-color-success" />}
          title={t("workflow.wizard.createdTitle")}
          description={t("workflow.wizard.createdDesc")}
          action={
            <div className="flex flex-wrap items-center justify-center gap-group">
              <Button
                size="md"
                variant="secondary"
                onClick={() => navigate(routes.projectOverview(createdProjectId))}
              >
                {t("workflow.wizard.goToOverview")}
              </Button>
              <Button
                size="md"
                icon={<Box className="h-4 w-4" />}
                onClick={() =>
                  navigate(buildDeploymentPath({ projectId: createdProjectId }))
                }
              >
                {t("workflow.wizard.buildImage")}
              </Button>
            </div>
          }
        />
      </PageStack>
    );
  }

  if (mode === "choose") {
    return (
      <PageStack>
        <PageHeader
          title={t("workflow.chooseModeTitle")}
          description={t("workflow.chooseModeDesc")}
          breadcrumbs={breadcrumbs}
          back
        />
        <div className="grid grid-cols-1 gap-page md:grid-cols-2">
          <Card
            as="section"
            padding="lg"
            className="flex flex-col justify-between gap-page"
          >
            <Stack gap="group">
              <div className="flex h-12 w-12 items-center justify-center rounded-surface bg-info-subtle text-color-info">
                <UploadCloud className="h-6 w-6" />
              </div>
              <h2 className="text-style-section-title text-color-foreground">
                {t("workflow.uploadModeTitle")}
              </h2>
              <p className="text-style-body text-color-muted-foreground">
                {t("workflow.uploadModeDesc")}
              </p>
            </Stack>
            <div>
              <Button
                size="md"
                icon={<UploadCloud className="h-4 w-4" />}
                onClick={() => setMode("upload")}
              >
                {t("workflow.uploadModeTitle")}
              </Button>
            </div>
          </Card>

          <Card
            as="section"
            padding="lg"
            className="flex flex-col justify-between gap-page"
          >
            <Stack gap="group">
              <div className="flex h-12 w-12 items-center justify-center rounded-surface bg-muted text-color-foreground">
                <BrainCircuit className="h-6 w-6" />
              </div>
              <h2 className="text-style-section-title text-color-foreground">
                {t("workflow.trainModeTitle")}
              </h2>
              <p className="text-style-body text-color-muted-foreground">
                {t("workflow.trainModeDesc")}
              </p>
            </Stack>
            <div>
              <Button
                size="md"
                variant="secondary"
                icon={<BrainCircuit className="h-4 w-4" />}
                onClick={() => navigate(routes.training)}
              >
                {t("workflow.trainModeTitle")}
              </Button>
            </div>
          </Card>
        </div>
      </PageStack>
    );
  }

  const wizardSteps: StepLineStep[] = [
    {
      id: "info",
      label: t("workflow.wizard.info"),
      icon: FileText,
      state:
        step === "info" ? "active" : infoValid ? "completed" : "pending",
    },
    {
      id: "artifacts",
      label: t("workflow.wizard.artifacts"),
      icon: Package,
      state:
        step === "artifacts"
          ? "active"
          : artifactsValid
            ? "completed"
            : "pending",
    },
    {
      id: "serving",
      label: t("workflow.wizard.serving"),
      icon: FileCode2,
      state:
        step === "serving"
          ? "active"
          : step === "review"
            ? "completed"
            : "pending",
    },
    {
      id: "review",
      label: t("workflow.wizard.review"),
      icon: ClipboardCheck,
      state: step === "review" ? "active" : "pending",
    },
  ];

  const stepOrder: WizardStepId[] = ["info", "artifacts", "serving", "review"];
  const currentIndex = stepOrder.indexOf(step);

  const canGoToStep = (targetId: WizardStepId, targetIndex: number) => {
    if (targetIndex <= currentIndex) return true;
    if (targetId === "artifacts") return infoValid;
    if (targetId === "serving" || targetId === "review") {
      return infoValid && artifactsValid;
    }
    return false;
  };

  const nextStepId =
    currentIndex < stepOrder.length - 1 ? stepOrder[currentIndex + 1] : null;
  const canAdvance = Boolean(
    nextStepId && canGoToStep(nextStepId, currentIndex + 1),
  );

  return (
    <PageStack>
      <PageHeader
        title={t("workflow.newProject")}
        description={t("workflow.newProjectDescription")}
        breadcrumbs={breadcrumbs}
        showBack
        onBack={() => {
          if (currentIndex === 0) setMode("choose");
          else setStep(stepOrder[currentIndex - 1]);
        }}
      />

      <Card padding="sm" className="overflow-x-auto">
        <StepLine
          steps={wizardSteps}
          color="primary"
          interactive
          canClickStep={(item, idx) =>
            canGoToStep(item.id as WizardStepId, idx)
          }
          onStepClick={(item) => setStep(item.id as WizardStepId)}
          className="@container min-w-0"
        />
      </Card>

      <form
        className="flex flex-col gap-page"
        onSubmit={(event) => {
          event.preventDefault();
          if (step !== "review") return;
          if (missingTransformerSchema) {
            toast.error(t("workflow.transformerSchemaRequired"));
            return;
          }
          save.mutate();
        }}
      >
        <Card padding="lg" className="flex flex-col gap-page">
          {step === "info" && (
            <ModelMetadataFields
              form={form}
              setField={(field, value) => setField(field, value)}
            />
          )}

          {step === "artifacts" && (
            <ModelArtifactFields
              form={form}
              setField={(field, value) => setField(field, value)}
              onRemoveArtifact={() => setField("source_artifact", null)}
              onRemoveAsset={(kind) => setField(`${kind}_file`, null)}
            />
          )}

          {step === "serving" && (
            <CodeDataFields
              form={form}
              project={null}
              onRemoveSourceCode={() => setField("source_code_file", null)}
              onRemoveReferenceData={() =>
                setField("reference_data_file", null)
              }
              setField={(field, value) => setField(field, value)}
            />
          )}

          {step === "review" && (
            <Stack gap="group">
              <Title
                title={t("workflow.wizard.reviewTitle")}
                description={t("workflow.wizard.reviewDesc")}
              />
              <div className="grid grid-cols-1 gap-section sm:grid-cols-2">
                <InfoItem label={t("workflow.name")} value={form.name || "—"} />
                <InfoItem label={t("flavor")} value={form.flavor} />
                <InfoItem
                  label={tCommon("fields.accessMode")}
                  value={tCommon(`fields.${form.access_mode}`)}
                />
                <InfoItem
                  label={t("uploadFlow.build.artifactFormat")}
                  value={t(`uploadFlow.build.${form.artifact_format}`)}
                />
              </div>
              <Divider />
              <Stack gap="group">
                {selectedFiles.length === 0 ? (
                  <p className="text-style-body text-color-muted-foreground">
                    {t("workflow.wizard.noOptionalFiles")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-inline">
                    {selectedFiles.map(({ label, file }) => (
                      <li
                        key={label}
                        className="flex flex-wrap items-center justify-between gap-inline rounded-compact border border-border bg-muted/30 px-3 py-2 text-style-body"
                      >
                        <span className="text-color-muted-foreground">
                          {label}
                        </span>
                        <span className="font-mono text-color-foreground">
                          {file.name} ({formatBytes(file.size)})
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Stack>
              {missingTransformerSchema && (
                <Callout
                  variant="danger"
                  description={t("workflow.transformerSchemaRequired")}
                />
              )}
            </Stack>
          )}

          {save.isError && (
            <Callout
              variant="danger"
              description={getApiErrorMessage(save.error, t("workflow.failed"))}
            />
          )}
        </Card>

        {save.isPending && (
          <Card padding="sm" className="shadow-control">
            <Loading
              variant="progress"
              size="md"
              value={uploadProgress}
              max={100}
              indeterminate={isIndeterminate}
              showPercent={!isIndeterminate}
              text={uploadStatusText}
              description={
                isIndeterminate ? undefined : t("workflow.uploadWaitHint")
              }
            />
          </Card>
        )}

        <div className="grid grid-cols-2 gap-4">
          <Button
            type="button"
            variant="secondary"
            fullWidth
            disabled={save.isPending}
            onClick={() => {
              if (currentIndex === 0) setMode("choose");
              else setStep(stepOrder[currentIndex - 1]);
            }}
          >
            {tCommon("actions.back")}
          </Button>
          {step !== "review" ? (
            <Button
              key="wizard-next"
              type="button"
              fullWidth
              disabled={!canAdvance}
              onClick={() => {
                if (nextStepId && canAdvance) setStep(nextStepId);
              }}
            >
              {tCommon("actions.next")}
            </Button>
          ) : (
            <Button
              key="wizard-submit"
              type="submit"
              fullWidth
              loading={save.isPending}
              disabled={
                missingTransformerSchema ||
                !form.name.trim() ||
                !form.source_artifact
              }
            >
              {t("workflow.wizard.createProject")}
            </Button>
          )}
        </div>
      </form>

      <ConfirmDialog
        open={blocker.state === "blocked"}
        title={tCommon("fields.unsavedChanges")}
        description={t("workflow.leaveHint")}
        onConfirm={() => blocker.state === "blocked" && blocker.proceed()}
        onCancel={() => blocker.state === "blocked" && blocker.reset()}
      />
    </PageStack>
  );
}
