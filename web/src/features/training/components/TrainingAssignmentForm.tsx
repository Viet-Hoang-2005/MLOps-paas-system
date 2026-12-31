import {
  useTrainingAssignmentForm,
  type TrainingAssignmentFormState,
  type RequirementsMode,
} from "@/features/training/hooks/useTrainingAssignmentForm";

import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";

import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { TextArea } from "@/shared/components/ui/TextArea";
import { Picker } from "@/shared/components/ui/Picker";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card } from "@/shared/components/ui/Card";

import { getJobStatusVariant } from "@/features/training/lib/status";
import type { TrainingJob } from "@/features/training/types";
import {
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";

import { Button } from "@/shared/components/ui/Button";

interface SectionProps {
  form: TrainingAssignmentFormState;
}

export function TrainingAssignmentForm({ job }: { job: TrainingJob }) {
  const form = useTrainingAssignmentForm(job);
  const {
    busy,
    choices,
    conflict,
    effectiveRequirements,
    files,
    inputChoices,
    inputModes,
    inputQuery,
    modelId,
    modes,
    name,
    onBack,
    outputQuery,
    projectId,
    removed,
    requirementsFile,
    requirementsMode,
    save,
    setBuildRequirements,
    setChoices,
    setConflict,
    setFiles,
    setInputChoices,
    setInputModes,
    setModelId,
    setModes,
    setRemoved,
    setRequirementsFile,
    setRequirementsMode,
    slots,
    t,
  } = form;
  const hasSlotFile = (slot: TrainingAssignmentFormState["slots"][number]) =>
    modes[slot] === "metadata"
      ? Boolean(choices[slot])
      : modes[slot] === "upload"
        ? Boolean(files[slot])
        : false;
  const missingInputSchema =
    hasSlotFile("transformer") && !hasSlotFile("input_schema");
  const missingLabelMapping =
    hasSlotFile("calibration") && !hasSlotFile("label_mapping");
  return (
    <div className="flex flex-col gap-page">
      <Card padding="lg" className="flex flex-col gap-relaxed shadow-control">
        <AssignmentJobSection form={form} />

        <hr className="border-border" />

        <AssignmentProjectSection form={form} />

        <hr className="border-border" />

        <AssignmentArtifactsSection form={form} />

        <hr className="border-border" />

        <AssignmentCodeDataSection form={form} />

        <hr className="border-border" />

        <AssignmentRequirementsSection form={form} />

        {(outputQuery.isError || conflict) && (
          <Button
            variant="secondary"
            onClick={() => {
              void outputQuery.refetch().then((result) => {
                if (!result.data) return;
                const selection = result.data.selection;
                setModelId(selection?.model_id ?? "");
                setChoices(selection?.artifacts ?? {});
                setModes(
                  Object.fromEntries(
                    Object.keys(selection?.artifacts ?? {}).map((key) => [
                      key,
                      "metadata",
                    ]),
                  ),
                );
                setInputModes(
                  Object.fromEntries(
                    ["source_code", "reference_data"].map((kind) => [
                      kind,
                      result.data?.[kind as "source_code" | "reference_data"]
                        ? "upload"
                        : "none",
                    ]),
                  ),
                );
                setInputChoices({});
                setFiles({});
                setRemoved([]);
                setRequirementsMode("from_input");
                setRequirementsFile(null);
                setBuildRequirements(null);
                setConflict(false);
              });
            }}
          >
            {t("studio.reload")}
          </Button>
        )}
      </Card>

      <div className="grid grid-cols-2 gap-4">
        <Button
          type="button"
          variant="secondary"
          fullWidth
          disabled={busy}
          onClick={onBack}
        >
          {t("actions.back", { ns: "common" })}
        </Button>
        <Button
          type="button"
          fullWidth
          loading={busy}
          disabled={
            conflict ||
            !outputQuery.data?.can_edit ||
            !modelId ||
            ["source_code", "reference_data"].some((kind) =>
              inputModes[kind] === "input"
                ? !inputChoices[kind] ||
                  inputQuery.isError ||
                  inputQuery.isLoading
                : inputModes[kind] === "upload"
                  ? !files[kind] &&
                    (!outputQuery.data?.[
                      kind as "source_code" | "reference_data"
                    ] ||
                      removed.includes(kind))
                  : false,
            ) ||
            slots.some((slot) =>
              modes[slot] === "metadata"
                ? !choices[slot]
                : modes[slot] === "upload"
                  ? !files[slot] ||
                    files[slot].size > 1024 * 1024 ||
                    !files[slot].name.toLowerCase().endsWith(".json")
                  : false,
            ) ||
            (requirementsMode === "upload" &&
              !requirementsFile &&
              !effectiveRequirements.trim()) ||
            missingInputSchema ||
            missingLabelMapping ||
            (projectId === "new" && !name.trim())
          }
          onClick={() => void save()}
        >
          {t("actions.save", { ns: "common" })}
        </Button>
      </div>
    </div>
  );
}

function AssignmentJobSection({ form }: SectionProps) {
  const {
    access,
    busy,
    choices,
    description,
    files,
    inputChoices,
    inputModes,
    job,
    jobsQuery,
    modelId,
    modes,
    name,
    outputQuery,
    pendingJob,
    projectId,
    removed,
    requirementsChanged,
    selectJob,
    setPendingJob,
    slots,
    suggestedProject,
    t,
  } = form;
  return (
    <Stack as="section" gap="group">
      <Title
        title={t("assignment.sourceTitle")}
        description={t("assignment.sourceDescription")}
      />
      <Select
        label={t("workspaceHistory.jobId")}
        value={job.id}
        disabled={busy || jobsQuery.isLoading || jobsQuery.isError}
        options={(jobsQuery.data ?? [job]).map((item) => ({
          value: item.id,
          label: formatResourceLabel(
            item.display_name || defaultDisplayName("training", item.id),
            item.id,
          ),
          hint: (
            <Badge variant={getJobStatusVariant(item.status)}>
              {t(`detail.statuses.${item.status}`)}
            </Badge>
          ),
          disabled:
            item.status !== "completed" ||
            !item.output_available ||
            item.deletion_pending,
        }))}
        onChange={(id) => {
          if (id === job.id) return;
          const saved = outputQuery.data?.selection;
          const dirty =
            Object.values(files).some(Boolean) ||
            removed.length > 0 ||
            Object.values(inputChoices).some(Boolean) ||
            ["source_code", "reference_data"].some(
              (kind) =>
                (inputModes[kind] ?? "none") !==
                (outputQuery.data?.[kind as "source_code" | "reference_data"]
                  ? "upload"
                  : "none"),
            ) ||
            requirementsChanged ||
            name !== "" ||
            description !== "" ||
            access !== "private" ||
            projectId !== (job.project_id ?? suggestedProject ?? "new") ||
            modelId !== (saved?.model_id ?? "") ||
            slots.some(
              (slot) =>
                (choices[slot] ?? "") !== (saved?.artifacts?.[slot] ?? "") ||
                (modes[slot] ?? "none") !==
                  (saved?.artifacts?.[slot] ? "metadata" : "none"),
            );
          if (dirty) setPendingJob(id);
          else selectJob(id);
        }}
      />
      {jobsQuery.isError && (
        <Button onClick={() => void jobsQuery.refetch()}>
          {t("studio.reload")}
        </Button>
      )}
      <ConfirmDialog
        open={Boolean(pendingJob)}
        title={t("fields.unsavedChanges", { ns: "common" })}
        description={t("studio.discard")}
        onCancel={() => setPendingJob(null)}
        onConfirm={() => {
          if (pendingJob) selectJob(pendingJob);
        }}
      />
    </Stack>
  );
}

function AssignmentProjectSection({ form }: SectionProps) {
  const {
    projects,
    access,
    accessOptions,
    busy,
    description,
    job,
    name,
    project,
    projectId,
    setAccess,
    setDescription,
    setName,
    setProjectId,
    t,
  } = form;
  return (
    <Stack as="section" gap="group">
      <Title
        title={t("assignment.projectTitle")}
        description={t("assignment.projectDescription")}
      />
      <Select
        label={t("studio.project")}
        required
        value={projectId}
        disabled={busy || Boolean(job.project_id)}
        onChange={setProjectId}
        options={[
          { value: "new", label: t("studio.newProject") },
          ...(projects?.models
            .filter((item) => item.is_active)
            .map((item) => ({
              value: item.id,
              label: formatResourceLabel(item.name, item.id),
            })) ?? []),
        ]}
      />
      {projectId === "new" ? (
        <div className="flex flex-col gap-section">
          <Input
            id="target-project-name"
            label={t("fields.name", { ns: "common" })}
            required
            value={name}
            disabled={busy}
            placeholder={t("createFlow.metadata.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
          <TextArea
            id="target-project-description"
            label={t("fields.description", { ns: "common" })}
            value={description}
            disabled={busy}
            placeholder={t("createFlow.metadata.descriptionPlaceholder")}
            onChange={(value) => setDescription(value)}
          />
          <Picker
            title={t("fields.accessMode", { ns: "common" })}
            value={access}
            disabled={busy}
            onChange={(value) => setAccess(value)}
            options={accessOptions}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-section">
          <Input
            id="target-project-name"
            label={t("fields.name", { ns: "common" })}
            value={project?.name ?? ""}
            readOnly
            disabled
          />
          <TextArea
            id="target-project-description"
            label={t("fields.description", { ns: "common" })}
            value={project?.description ?? ""}
            readOnly
            disabled
          />
          <Picker
            title={t("fields.accessMode", { ns: "common" })}
            value={(project?.access_mode as "private" | "public") ?? "private"}
            disabled
            onChange={() => {}}
            options={accessOptions}
          />
          <Callout variant="info" title={t("studio.metadataReadOnly")} />
        </div>
      )}
    </Stack>
  );
}

const ARTIFACT_GROUPS = [
  {
    key: "inputContract",
    titleKey: "assignment.inputContractSection",
    descriptionKey: "assignment.inputContractDescription",
    slots: ["transformer", "input_schema"],
    defaultOpen: true,
  },
  {
    key: "calibrationContract",
    titleKey: "assignment.calibrationContractSection",
    descriptionKey: "assignment.calibrationContractDescription",
    slots: ["calibration", "label_mapping"],
    defaultOpen: true,
  },
  {
    key: "evaluation",
    titleKey: "assignment.evaluationSection",
    descriptionKey: "assignment.evaluationDescription",
    slots: ["metrics", "params", "model_insights", "feature_importance"],
    defaultOpen: false,
  },
] as const;

function ArtifactSlotField({
  slot,
  form,
}: {
  slot: TrainingAssignmentFormState["slots"][number];
  form: TrainingAssignmentFormState;
}) {
  const {
    busy,
    calibrationOptions,
    choices,
    files,
    metadataOptions,
    modes,
    setChoices,
    setFiles,
    setModes,
    t,
    transformerOptions,
  } = form;
  return (
    <div className="flex flex-col gap-inline">
      <Select
        label={t(`studio.artifactSelection.${slot}`)}
        value={modes[slot] ?? "none"}
        options={[
          {
            value: "none",
            label: t("studio.artifactSelection.none"),
          },
          {
            value: "metadata",
            label: t("studio.artifactSelection.fromMetadata"),
          },
          ...(slot === "transformer" || slot === "calibration"
            ? []
            : [
                {
                  value: "upload",
                  label: t("studio.artifactSelection.upload"),
                },
              ]),
        ]}
        disabled={busy}
        onChange={(value) => {
          setModes((old) => ({ ...old, [slot]: value }));
          setChoices((old) => ({ ...old, [slot]: "" }));
          setFiles((old) => ({ ...old, [slot]: null }));
        }}
      />
      {modes[slot] === "metadata" && (
        <Select
          aria-label={`${t(`studio.artifactSelection.${slot}`)}: ${t("studio.artifactSelection.chooseMetadata")}`}
          value={choices[slot] ?? ""}
          placeholder={t("studio.artifactSelection.chooseMetadata")}
          options={
            slot === "transformer"
              ? transformerOptions
              : slot === "calibration"
                ? calibrationOptions
                : metadataOptions
          }
          disabled={busy}
          onChange={(value) =>
            setChoices((old) => ({ ...old, [slot]: value }))
          }
        />
      )}
      {modes[slot] === "upload" && (
        <FileDropzone
          accept=".json"
          title={files[slot]?.name ?? t("studio.artifactSelection.upload")}
          subtitle={t("studio.artifactSelection.jsonLimit")}
          hasFile={Boolean(files[slot])}
          disabled={busy}
          onRemove={() => setFiles((old) => ({ ...old, [slot]: null }))}
          onChange={(file) => setFiles((old) => ({ ...old, [slot]: file }))}
        />
      )}
    </div>
  );
}

function AssignmentArtifactsSection({ form }: SectionProps) {
  const { busy, choices, files, modelId, modelOptions, modes, setModelId, t } =
    form;
  const hasSlotFile = (slot: TrainingAssignmentFormState["slots"][number]) =>
    modes[slot] === "metadata"
      ? Boolean(choices[slot])
      : modes[slot] === "upload"
        ? Boolean(files[slot])
        : false;
  const missingInputSchema =
    hasSlotFile("transformer") && !hasSlotFile("input_schema");
  const missingLabelMapping =
    hasSlotFile("calibration") && !hasSlotFile("label_mapping");
  return (
    <Stack as="section" gap="group">
      <Title
        title={t("assignment.artifactsTitle")}
        description={t("assignment.artifactsDescription")}
      />
      <Select
        label={t("studio.artifactSelection.model")}
        value={modelId}
        placeholder={t("studio.artifactSelection.chooseModel")}
        options={modelOptions}
        onChange={setModelId}
        disabled={busy}
      />
      <div className="flex flex-col gap-group">
        {ARTIFACT_GROUPS.map((group) => {
          const selected = group.slots.filter(
            (slot) => (modes[slot] ?? "none") !== "none",
          ).length;
          return (
            <CollapsibleSection
              key={group.key}
              title={t(group.titleKey)}
              defaultOpen={group.defaultOpen}
              badge={
                selected > 0 ? (
                  <Badge variant="neutral">
                    {t("assignment.selectedCount", { count: selected })}
                  </Badge>
                ) : undefined
              }
            >
              <div className="grid gap-4 md:grid-cols-2">
                {group.slots.map((slot) => (
                  <ArtifactSlotField key={slot} slot={slot} form={form} />
                ))}
              </div>
              {group.key === "inputContract" && missingInputSchema && (
                <div className="mt-4">
                  <Callout
                    variant="warning"
                    title={t("assignment.transformerRequiresSchemaTitle")}
                    description={t(
                      "assignment.transformerRequiresSchemaDescription",
                    )}
                  />
                </div>
              )}
              {group.key === "calibrationContract" && missingLabelMapping && (
                <div className="mt-4">
                  <Callout
                    variant="warning"
                    title={t("assignment.calibrationRequiresLabelMappingTitle")}
                    description={t(
                      "assignment.calibrationRequiresLabelMappingDescription",
                    )}
                  />
                </div>
              )}
            </CollapsibleSection>
          );
        })}
      </div>
    </Stack>
  );
}

function AssignmentCodeDataSection({ form }: SectionProps) {
  const {
    busy,
    files,
    inputChoices,
    inputModes,
    inputQuery,
    outputQuery,
    removed,
    setFiles,
    setInputChoices,
    setInputModes,
    setRemoved,
    t,
  } = form;
  return (
    <Stack as="section" gap="group">
      <Title
        title={t("assignment.codeDataTitle")}
        description={t("assignment.codeDataDescription")}
      />
      <div className="grid gap-4 md:grid-cols-2">
        {(["source_code", "reference_data"] as const).map((kind) => {
          const mode = inputModes[kind] ?? "none";
          const existing = !removed.includes(kind) && outputQuery.data?.[kind];
          return (
            <div key={kind} className="flex flex-col gap-inline">
              <Select
                label={t(`studio.${kind}`)}
                value={mode}
                disabled={busy}
                options={[
                  {
                    value: "none",
                    label: t("studio.artifactSelection.none"),
                  },
                  {
                    value: "input",
                    label: t(`studio.artifactSelection.${kind}Input`),
                  },
                  {
                    value: "upload",
                    label: t(`studio.artifactSelection.${kind}Upload`),
                  },
                ]}
                onChange={(value) => {
                  setInputModes((old) => ({ ...old, [kind]: value }));
                  setInputChoices((old) => ({ ...old, [kind]: "" }));
                  setFiles((old) => ({ ...old, [kind]: null }));
                  setRemoved((old) =>
                    value === "none" && outputQuery.data?.[kind]
                      ? [...new Set([...old, kind])]
                      : old.filter((item) => item !== kind),
                  );
                }}
              />
              {mode === "input" && (
                <>
                  <Select
                    aria-label={t(`studio.artifactSelection.${kind}Input`)}
                    placeholder={t(`studio.artifactSelection.${kind}Input`)}
                    value={inputChoices[kind] ?? ""}
                    disabled={
                      busy || inputQuery.isLoading || inputQuery.isError
                    }
                    options={(inputQuery.data?.entries ?? [])
                      .filter(
                        (entry) =>
                          entry.kind !== "folder" &&
                          entry.path
                            .toLowerCase()
                            .endsWith(kind === "source_code" ? ".py" : ".csv"),
                      )
                      .map((entry) => ({
                        value: entry.path,
                        label: entry.path,
                      }))}
                    onChange={(value) =>
                      setInputChoices((old) => ({ ...old, [kind]: value }))
                    }
                  />
                  {inputQuery.isError && (
                    <Button onClick={() => void inputQuery.refetch()}>
                      {t("studio.reload")}
                    </Button>
                  )}
                </>
              )}
              {mode === "upload" && (
                <FileDropzone
                  accept={kind === "source_code" ? ".py" : ".csv"}
                  title={
                    files[kind]?.name ??
                    (existing
                      ? existing.name
                      : t(`studio.artifactSelection.${kind}Upload`))
                  }
                  subtitle={t("studio.optionalArtifact")}
                  hasFile={Boolean(files[kind] || existing)}
                  disabled={busy}
                  onRemove={() => {
                    setFiles((old) => ({ ...old, [kind]: null }));
                    if (outputQuery.data?.[kind])
                      setRemoved((old) => [...new Set([...old, kind])]);
                  }}
                  onChange={(file) => {
                    setFiles((old) => ({ ...old, [kind]: file }));
                    setRemoved((old) => old.filter((item) => item !== kind));
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
    </Stack>
  );
}

function AssignmentRequirementsSection({ form }: SectionProps) {
  const {
    buildRequirements,
    busy,
    effectiveRequirements,
    job,
    outputQuery,
    requirementsFile,
    requirementsMode,
    setBuildRequirements,
    setRequirementsFile,
    setRequirementsMode,
    t,
  } = form;
  return (
    <Stack as="section" gap="group">
      <Title
        title={t("assignment.requirementsTitle")}
        description={t("assignment.requirementsDescription")}
      />
      <Select
        label={t("assignment.requirementsSelectLabel")}
        value={requirementsMode}
        disabled={busy}
        options={[
          { value: "none", label: t("assignment.requirementsNone") },
          {
            value: "from_input",
            label: t("assignment.requirementsFromInput"),
          },
          {
            value: "upload",
            label: t("assignment.requirementsUpload"),
          },
        ]}
        onChange={(val) => {
          const mode = val as RequirementsMode;
          setRequirementsMode(mode);
          if (mode === "none") {
            setBuildRequirements("");
            setRequirementsFile(null);
          } else if (mode === "from_input") {
            setBuildRequirements(
              outputQuery.data?.build_requirements_text ??
                job.requirements_text ??
                "",
            );
            setRequirementsFile(null);
          } else if (mode === "upload") {
            setBuildRequirements(requirementsFile ? buildRequirements : "");
          }
        }}
      />
      {requirementsMode === "upload" && (
        <FileDropzone
          accept=".txt,text/plain"
          disabled={busy}
          title={requirementsFile?.name ?? t("assignment.uploadRequirements")}
          subtitle={t("assignment.uploadRequirementsHint")}
          hasFile={Boolean(requirementsFile)}
          onRemove={() => {
            setRequirementsFile(null);
            setBuildRequirements("");
          }}
          onChange={(file) => {
            setRequirementsFile(file);
            if (file) {
              void file.text().then((content) => setBuildRequirements(content));
            }
          }}
        />
      )}
      {requirementsMode !== "none" && (
        <TextArea
          id="build-requirements"
          label={t("studio.buildRequirements")}
          disabled={busy}
          value={effectiveRequirements}
          onChange={(value) => setBuildRequirements(value)}
          placeholder={"scikit-learn==1.7.2\npandas==2.2.1\nnumpy==1.26.4"}
          minHeight="min-h-36"
        />
      )}
    </Stack>
  );
}
