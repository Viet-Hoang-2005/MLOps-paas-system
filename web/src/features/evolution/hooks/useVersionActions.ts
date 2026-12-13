import {
  addSupplementalArtifacts,
  getVersionReferencePreview,
  type SupplementalArtifactsPayload,
} from "@/features/evolution/api/evolutionApi";
import { cacheVersionUpdate } from "@/features/evolution/cache";
import { useQuery } from "@tanstack/react-query";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getApiErrorMessage } from "@/shared/api/errors";
import { toast } from "@/shared/lib/toastStore";
import { deleteModelVersion } from "@/features/evolution/api/evolutionApi";
import type { ModelVersion } from "@/features/evolution/types";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";

export function useDeleteVersion(projectId: string, onSettled: () => void) {
  const queryClient = useQueryClient();
  const { t } = useTranslation("evolution");
  const versionsKey = evolutionQueryKeys.versions(projectId);

  const deleteMutation = useMutation({
    mutationFn: (target: ModelVersion) => deleteModelVersion(target.id),
    onSuccess: async (_data, target) => {
      onSettled();
      await queryClient.cancelQueries({ queryKey: versionsKey });
      queryClient.setQueryData<ModelVersion[]>(versionsKey, (items) =>
        items?.map((item) =>
          item.id === target.id ? { ...item, deletion_requested: true } : item,
        ),
      );
      toast.success(
        t("workspace.deleteVersionQueued", { version: target.version }),
      );
      await queryClient.invalidateQueries({
        queryKey: versionsKey,
      });
    },
    onError: (err) => {
      onSettled();
      toast.error(getApiErrorMessage(err, t("workspace.deleteVersionFailed")));
    },
  });

  return deleteMutation;
}

export function useSupplementalArtifacts(
  projectId: string,
  versionId: string,
  payload: SupplementalArtifactsPayload | null,
  options: {
    onSuccess: () => void;
    afterUpdate?: () => void;
    onError: (error: Error) => void;
  },
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      payload ? addSupplementalArtifacts(versionId, payload) : undefined,
    onSuccess: (updated) => {
      options.onSuccess();
      if (updated?.project_id === projectId)
        void cacheVersionUpdate(client, updated);
      options.afterUpdate?.();
    },
    onError: options.onError,
  });
}

export const useVersionReferencePreview = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: evolutionQueryKeys.referencePreview(id),
    queryFn: () => getVersionReferencePreview(id),
    enabled,
  });
