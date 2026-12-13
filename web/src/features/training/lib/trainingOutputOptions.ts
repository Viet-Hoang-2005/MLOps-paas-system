import type { assignTrainingProject } from "@/features/training/api/trainingAssignmentApi";
import type { TrainingJobModelOutputSummary } from "@/features/training/types";

type AssignmentArgs = Parameters<typeof assignTrainingProject>;

export function buildAssignmentProjectPayload(input: {
  projectId: string;
  newId: string;
  name: string;
  description: string;
  access: "private" | "public";
}): AssignmentArgs[2] {
  return input.projectId === "new"
    ? {
        new_project: {
          id: input.newId,
          name: input.name,
          description: input.description,
          access_mode: input.access,
        },
      }
    : { project_id: input.projectId };
}

export function buildAssignmentSelectionPayload(input: {
  modelId: string;
  slots: readonly string[];
  modes: Record<string, string>;
  choices: Record<string, string>;
  files: Record<string, File | null>;
}): AssignmentArgs[3] {
  return {
    modelId: input.modelId,
    artifacts: Object.fromEntries(
      input.slots
        .filter((slot) => input.modes[slot] === "metadata")
        .map((slot) => [slot, input.choices[slot]]),
    ),
    files: Object.fromEntries(
      input.slots
        .filter((slot) => input.modes[slot] === "upload")
        .map((slot) => [slot, input.files[slot]]),
    ),
  };
}

export function trainingOutputOptions(
  available: NonNullable<TrainingJobModelOutputSummary["available_outputs"]>,
) {
  const modelOptions = available
    .filter((a) => a.metadata.group === "model")
    .map((a) => ({
      value: a.id,
      label: a.relative_path,
      hint: `${a.size_bytes} bytes`,
    }));
  const metadataOptions = available
    .filter(
      (a) =>
        a.metadata.group === "metadata" &&
        a.relative_path.toLowerCase().endsWith(".json") &&
        a.size_bytes <= 1024 * 1024,
    )
    .map((a) => ({ value: a.id, label: a.relative_path }));
  const calibrationOptions = available
    .filter(
      (a) =>
        a.metadata.group === "metadata" &&
        a.relative_path.toLowerCase().endsWith("/calibration.json") &&
        a.size_bytes > 0 &&
        a.size_bytes <= 16 * 1024,
    )
    .map((a) => ({ value: a.id, label: a.relative_path }));
  const transformerOptions = available
    .filter(
      (a) =>
        a.metadata.group === "metadata" &&
        a.relative_path.toLowerCase().endsWith(".skops") &&
        a.size_bytes > 0 &&
        a.size_bytes <= 100 * 1024 ** 2,
    )
    .map((a) => ({ value: a.id, label: a.relative_path }));
  return {
    modelOptions,
    metadataOptions,
    calibrationOptions,
    transformerOptions,
  };
}
