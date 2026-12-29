import {
  buildPreview,
  buildTraining,
  cancelBuildById,
  deleteBuildById,
  rebuildById,
  renameBuild,
} from "@/features/deployments/api/buildApi";
import { renameDeployment } from "@/features/deployments/api/deploymentApi";
import { projectQueryKeys } from "@/features/projects/queryKeys";
import { versionQueryKeys } from "@/features/versions/queryKeys";
import type { Build } from "@/features/deployments/types";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { useMutation, useQueryClient } from "@tanstack/react-query";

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
  const rename = useMutation({
    mutationFn: ({
      id,
      displayName,
    }: {
      id: string;
      displayName: string | null;
    }) => renameBuild(id, displayName),
    onSuccess: async (build) => {
      client.setQueryData(deploymentQueryKeys.build(build.id), build);
      await invalidate(build.id);
      if (projectId) {
        void client.invalidateQueries({
          queryKey: versionQueryKeys.versions(projectId),
        });
      }
      void client.invalidateQueries({
        queryKey: deploymentQueryKeys.deployments(),
      });
    },
  });
  return { rebuild, remove, rename };
}

export function useRenameDeployment(projectId?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      displayName,
    }: {
      id: string;
      displayName: string | null;
    }) => renameDeployment(id, displayName),
    onSuccess: async (deployment) => {
      client.setQueryData(
        deploymentQueryKeys.deployment(deployment.id),
        deployment,
      );
      await client.invalidateQueries({
        queryKey: deploymentQueryKeys.deployments(),
      });
      if (projectId) {
        void client.invalidateQueries({
          queryKey: projectQueryKeys.detail(projectId),
        });
      }
    },
  });
}

type BuildStart =
  | { kind: "rebuild"; id: string }
  | {
      kind: "training" | "preview";
      id: string;
      revision: number;
      displayName?: string;
    };

export function useBuildStart(onStarted: (build: Build) => void) {
  const client = useQueryClient();
  const start = useMutation({
    mutationFn: (input: BuildStart) => {
      switch (input.kind) {
        case "rebuild":
          return rebuildById(input.id);
        case "training":
          return buildTraining(input.id, input.revision, input.displayName);
        case "preview":
          return buildPreview(input.id, input.revision, input.displayName);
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
