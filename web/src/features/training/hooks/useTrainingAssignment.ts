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
