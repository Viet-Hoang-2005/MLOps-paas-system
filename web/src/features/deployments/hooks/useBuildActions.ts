import { cancelBuildById } from "@/features/deployments/api/buildApi";
import { buildPreview } from "@/features/deployments/api/buildApi";
import { buildTraining } from "@/features/deployments/api/buildApi";
import type { Build } from "@/features/deployments/types";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  deleteBuildById,
  rebuildById,
} from "@/features/deployments/api/buildApi";

export function useBuildActions(projectId?: string) {
  const client = useQueryClient();
  const invalidate = async (id: string) => {
    await Promise.all([
      client.invalidateQueries({
        queryKey: deploymentQueryKeys.history(projectId ?? ""),
      }),
      client.invalidateQueries({ queryKey: deploymentQueryKeys.build(id) }),
    ]);
  };
  const rebuild = useMutation({
    mutationFn: rebuildById,
    onSuccess: async (build) => {
      client.setQueryData(deploymentQueryKeys.build(build.id), build);
      await invalidate(build.id);
    },
  });
  const remove = useMutation({
    mutationFn: deleteBuildById,
    onSuccess: async (build) => {
      client.setQueryData(deploymentQueryKeys.build(build.id), build);
      await invalidate(build.id);
    },
  });
  return { rebuild, remove };
}

type BuildStart =
  | { kind: "rebuild"; id: string }
  | { kind: "training" | "preview"; id: string; revision: number };

export function useBuildStart(onStarted: (build: Build) => void) {
  const client = useQueryClient();
  const start = useMutation({
    mutationFn: (input: BuildStart) => {
      switch (input.kind) {
        case "rebuild":
          return rebuildById(input.id);
        case "training":
          return buildTraining(input.id, input.revision);
        case "preview":
          return buildPreview(input.id, input.revision);
      }
    },
    onSuccess: (result) => {
      client.setQueryData(deploymentQueryKeys.build(result.id), result);
      void client.invalidateQueries({
        queryKey: deploymentQueryKeys.history(result.project_id),
      });
      onStarted(result);
    },
    onError: (err: unknown) => {
      const status =
        err && typeof err === "object" && "response" in err
          ? (err as { response?: { status?: number } }).response?.status
          : undefined;
      // The training output changed since this list was loaded: reload it so the next
      // attempt carries the current output_revision.
      if (status === 409) {
        void client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() });
      }
    },
  });

  const cancel = useMutation({
    mutationFn: cancelBuildById,
    onSuccess: (_, buildId) =>
      client.invalidateQueries({
        queryKey: deploymentQueryKeys.build(buildId),
      }),
  });

  return { start, cancel };
}
