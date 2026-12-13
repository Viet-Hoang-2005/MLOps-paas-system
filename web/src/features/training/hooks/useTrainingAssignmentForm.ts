import {
  buildAssignmentProjectPayload,
  buildAssignmentSelectionPayload,
  trainingOutputOptions,
} from "@/features/training/lib/trainingOutputOptions";
import { useAssignTrainingOutput } from "@/features/training/hooks/useTrainingAssignment";
import { useTrainingAssignmentJobs } from "@/features/training/hooks/useTrainingAssignmentJobs";
import { useTrainingOutput } from "@/features/training/hooks/useTrainingOutput";

import { useTrainingInput } from "@/features/training/hooks/useTrainingInput";
import { useProjectList } from "@/features/projects/hooks/useModelProjects";

import { useEffect, useRef, useState } from "react";

import { toast } from "@/shared/lib/toastStore";

import type { TrainingJob } from "@/features/training/types";

import { isTrainingRevisionConflict } from "@/features/training/api/trainingApi";

import { useNavigate, useSearchParams } from "react-router-dom";

import { useTranslation } from "react-i18next";

import { getApiErrorMessage } from "@/shared/api/errors";

export type RequirementsMode = "none" | "from_input" | "upload";

export function useTrainingAssignmentForm(job: TrainingJob) {
  const { t } = useTranslation("training");
  const assignOutput = useAssignTrainingOutput();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const suggestedProject = params.get("project") ?? undefined;
  const onBack = () =>
    navigate(
      `/dashboard/training/workspaces/${job.workspace_id}/job/${job.id}`,
    );
  const inputQuery = useTrainingInput(job.id, true, Infinity);
  const [inputModes, setInputModes] = useState<Record<string, string>>({});
  const [inputChoices, setInputChoices] = useState<Record<string, string>>({});
  const [pendingJob, setPendingJob] = useState<string | null>(null);
  const jobsQuery = useTrainingAssignmentJobs(job.workspace_id);
  const selectJob = (id: string) =>
    navigate(
      `/dashboard/training/workspaces/${job.workspace_id}/job/${id}/project`,
    );
  const outputQuery = useTrainingOutput(job.id);
  const { data: projects } = useProjectList();
  const [projectId, setProjectId] = useState(
    job.project_id ?? suggestedProject ?? "new",
  );
  const [newId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [access, setAccess] = useState<"private" | "public">("private");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const slots = [
    "label_mapping",
    "input_schema",
    "metrics",
    "params",
    "model_insights",
    "feature_importance",
    "transformer",
    "calibration",
  ] as const;
  const [modelId, setModelId] = useState("");
  const [modes, setModes] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Record<string, string>>({});
  const hydrated = useRef(false);
  useEffect(() => {
    if (!outputQuery.data || hydrated.current) return;
    hydrated.current = true;
    setInputModes(
      Object.fromEntries(
        ["source_code", "reference_data"].map((kind) => [
          kind,
          outputQuery.data?.[kind as "source_code" | "reference_data"]
            ? "upload"
            : "none",
        ]),
      ),
    );
    const selection = outputQuery.data.selection;
    setModelId(selection?.model_id ?? "");
    setChoices(selection?.artifacts ?? {});
    setModes(
      Object.fromEntries(
        Object.keys(selection?.artifacts ?? {}).map((key) => [key, "metadata"]),
      ),
    );
  }, [outputQuery.data]);
  const available = outputQuery.data?.available_outputs ?? [];
  const {
    modelOptions,
    metadataOptions,
    calibrationOptions,
    transformerOptions,
  } = trainingOutputOptions(available);
  const [removed, setRemoved] = useState<string[]>([]);
  const [requirementsMode, setRequirementsMode] =
    useState<RequirementsMode>("from_input");
  const [requirementsFile, setRequirementsFile] = useState<File | null>(null);
  const [buildRequirements, setBuildRequirements] = useState<string | null>(
    null,
  );
  const project = projects?.models.find((item) => item.id === projectId);

  const accessOptions = [
    {
      value: "private" as const,
      title: t("access.privateTitle", { ns: "common" }),
      description: t("access.privateDescription", { ns: "common" }),
    },
    {
      value: "public" as const,
      title: t("access.publicTitle", { ns: "common" }),
      description: t("access.publicDescription", { ns: "common" }),
    },
  ];

  const originalRequirements =
    outputQuery.data?.build_requirements_text ?? job.requirements_text ?? "";
  const effectiveRequirements =
    requirementsMode === "none"
      ? ""
      : (buildRequirements ?? originalRequirements);
  const requirementsChanged =
    effectiveRequirements !== originalRequirements || Boolean(requirementsFile);

  async function save() {
    setBusy(true);
    try {
      const output = outputQuery.data;
      if (!output) throw new Error(t("studio.reload"));
      await assignOutput({
        jobId: job.id,
        output,
        source: {
          source_code:
            inputModes.source_code === "input"
              ? inputChoices.source_code
              : files.source_code,
          reference_data:
            inputModes.reference_data === "input"
              ? inputChoices.reference_data
              : files.reference_data,
        },
        removeAssets: removed,
        requirements: requirementsChanged ? effectiveRequirements : undefined,
        project: buildAssignmentProjectPayload({
          projectId,
          newId,
          name,
          description,
          access,
        }),
        selection: buildAssignmentSelectionPayload({
          modelId,
          slots,
          modes,
          choices,
          files,
        }),
        onOutputSaved: () => {
          setRemoved([]);
          setBuildRequirements(null);
          setRequirementsFile(null);
        },
      });
      navigate("/dashboard/training");
    } catch (error) {
      if (isTrainingRevisionConflict(error)) setConflict(true);
      toast.error(getApiErrorMessage(error, t("studio.failed")));
    } finally {
      setBusy(false);
    }
  }
  return {
    projects,
    access,
    accessOptions,
    buildRequirements,
    busy,
    calibrationOptions,
    choices,
    conflict,
    description,
    effectiveRequirements,
    files,
    inputChoices,
    inputModes,
    inputQuery,
    job,
    jobsQuery,
    metadataOptions,
    modelId,
    modelOptions,
    modes,
    name,
    onBack,
    outputQuery,
    pendingJob,
    project,
    projectId,
    removed,
    requirementsChanged,
    requirementsFile,
    requirementsMode,
    save,
    selectJob,
    setAccess,
    setBuildRequirements,
    setChoices,
    setConflict,
    setDescription,
    setFiles,
    setInputChoices,
    setInputModes,
    setModelId,
    setModes,
    setName,
    setPendingJob,
    setProjectId,
    setRemoved,
    setRequirementsFile,
    setRequirementsMode,
    slots,
    suggestedProject,
    t,
    transformerOptions,
  };
}

export type TrainingAssignmentFormState = ReturnType<
  typeof useTrainingAssignmentForm
>;
