import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type { TrainingJob } from "@/features/training/types";
export async function assignTrainingProject(
  id: string,
  outputRevision: number,
  project:
    | { project_id: string }
    | {
        new_project: {
          id: string;
          name: string;
          description: string;
          access_mode: "private" | "public";
        };
      },
  selection: {
    modelId: string;
    artifacts: Record<string, string>;
    files: Record<string, File | null>;
  },
) {
  const data = new FormData();
  data.append("output_revision", String(outputRevision));
  data.append("model_id", selection.modelId);
  data.append("artifacts", JSON.stringify(selection.artifacts));
  if ("project_id" in project) data.append("project_id", project.project_id);
  else data.append("new_project", JSON.stringify(project.new_project));
  for (const [slot, file] of Object.entries(selection.files))
    if (file) data.append(slot + "_file", file);
  return (
    await apiClient.post<TrainingJob>(
      controlPlaneURL(`/training-jobs/${id}/project/`),
      data,
    )
  ).data;
}
