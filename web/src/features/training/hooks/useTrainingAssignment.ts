import { useRef } from "react";
import { useTrainingOutputActions } from "./useTrainingOutput";
import { downloadWorkspaceSelection } from "@/features/training/api/workspaceApi";
import type { TrainingJobModelOutputSummary } from "@/features/training/types";
import { useQueryClient } from "@tanstack/react-query";
import { assignTrainingProject } from "@/features/training/api/trainingAssignmentApi";
import { cacheAssignment } from "@/features/training/cache";

export function useTrainingAssignment() {
  const client = useQueryClient();
  return async (...args: Parameters<typeof assignTrainingProject>) => {
    const assigned = await assignTrainingProject(...args);
    const project = args[2];
    const projectId =
      "project_id" in project ? project.project_id : project.new_project.id;
    await cacheAssignment(client, assigned, assigned.project_id ?? projectId);
  };
}

type AssignmentArgs = Parameters<typeof assignTrainingProject>;
type SourceKind = "source_code" | "reference_data";
type Source = Partial<Record<SourceKind, string | File | null>>;
const sourceKinds = ["source_code", "reference_data"] as const;

interface AssignmentInput {
  jobId: string;
  output: TrainingJobModelOutputSummary;
  source: Source;
  removeAssets: string[];
  requirements?: string;
  project: AssignmentArgs[2];
  selection: AssignmentArgs[3];
  onOutputSaved: () => void;
}

export function useAssignTrainingOutput() {
  const assign = useTrainingAssignment();
  const { patch } = useTrainingOutputActions();
  const processing = useRef(false);
  const saved = useRef<{
    jobId: string;
    revision: number;
    source: Source;
  } | null>(null);

  return async (input: AssignmentInput) => {
    if (processing.current)
      throw new Error("Assignment is already in progress.");
    processing.current = true;
    try {
      const { jobId, source, removeAssets, requirements, project, selection } =
        input;
      let { output } = input;
      const previous = saved.current;
      const reusable =
        previous?.jobId === jobId &&
        previous.revision === output.output_revision;
      const files: Partial<Record<SourceKind, File>> = {};
      for (const kind of sourceKinds) {
        const value = source[kind];
        if (!value || (reusable && value === previous.source[kind])) continue;
        if (typeof value === "string") {
          const { blob } = await downloadWorkspaceSelection(
            jobId,
            "input",
            value,
          );
          const filename = value.split("/").pop()!;
          const type = kind === "source_code" ? "text/x-python" : "text/csv";
          files[kind] = new File([blob], filename, { type });
        } else {
          files[kind] = value;
        }
      }
      if (
        Object.keys(files).length ||
        removeAssets.length ||
        requirements !== undefined
      ) {
        output = await patch(jobId, {
          output_revision: output.output_revision,
          source_code_file: files.source_code,
          reference_data_file: files.reference_data,
          remove_assets: removeAssets,
          build_requirements_text: requirements,
        });
        saved.current = {
          jobId,
          revision: output.output_revision,
          source: { ...source },
        };
        input.onOutputSaved();
      }
      await assign(jobId, output.output_revision, project, selection);
      saved.current = null;
    } finally {
      processing.current = false;
    }
  };
}
