import { useMutation, useQueryClient } from "@tanstack/react-query";
import { notificationQueryKeys } from "@/features/notifications/queryKeys";
import {
  createPreviewProject,
  updatePreview,
  uploadPreviewSingleAsset,
  removePreviewAsset,
} from "@/features/projects/api/previewApi";
import { invalidatePreview } from "@/features/projects/cache";
import type {
  ModelBuildFormValues,
  PreviewSingleAssetKind,
} from "@/features/projects/previewTypes";

type PreviewTarget =
  { id: string; revision: number; removedKinds: string[] } | undefined;

export function useSavePreview(
  form: ModelBuildFormValues,
  target: PreviewTarget,
  progress: {
    onStart: (file?: { kind: string; file: File }) => void;
    onProgress: (percent: number, kind: string, filename?: string) => void;
    onComplete: () => void;
  },
  callbacks: {
    onSaved: (id: string) => void;
    afterRefresh: (id: string) => void;
  },
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const files = {
        source_artifact: form.source_artifact,
        source_code: form.source_code_file,
        reference_data: form.reference_data_file,
        label_mapping: form.label_mapping_file,
        transformer: form.transformer_file,
        calibration: form.calibration_file,
        metrics: form.metrics_file,
        params: form.params_file,
        model_insights: form.model_insights_file,
        feature_importance: form.feature_importance_file,
        input_schema: form.input_schema_file,
      };
      const pending = Object.entries(files)
        .filter((entry): entry is [string, File] => Boolean(entry[1]))
        .map(([kind, file]) => ({ kind, file }));
      const total = pending.reduce((bytes, item) => bytes + item.file.size, 0);
      const loaded = new Map<string, number>();
      progress.onStart(pending[0]);
      const onProgress = (kind: string, percent: number) => {
        const file = pending.find((item) => item.kind === kind)?.file;
        loaded.set(kind, Math.round((percent / 100) * (file?.size ?? 0)));
        const bytes = [...loaded.values()].reduce((sum, size) => sum + size, 0);
        progress.onProgress(
          total ? Math.min(99, Math.round((bytes / total) * 100)) : 100,
          kind,
          file?.name,
        );
      };

      let id: string;
      if (target) {
        await updatePreview(
          target.id,
          target.revision,
          form,
          target.removedKinds,
          onProgress,
        );
        id = target.id;
      } else {
        id = (await createPreviewProject(form, onProgress)).id;
      }
      progress.onComplete();
      return id;
    },
    onSuccess: async (id) => {
      callbacks.onSaved(id);
      await Promise.all([
        invalidatePreview(client, id),
        client.invalidateQueries({ queryKey: notificationQueryKeys.all }),
      ]);
      callbacks.afterRefresh(id);
    },
  });
}

export function usePreviewActions(projectId: string) {
  return {
    upload: (kind: PreviewSingleAssetKind, file: File) =>
      uploadPreviewSingleAsset(projectId, kind, file),
    remove: (kind: PreviewSingleAssetKind) =>
      removePreviewAsset(projectId, kind),
  };
}

export const useUploadPreviewAsset = (
  projectId: string,
  kind: PreviewSingleAssetKind,
  file: File | null,
  callbacks: {
    onSuccess: () => void | Promise<void>;
    onError: (error: Error) => void;
  },
) =>
  useMutation({
    mutationFn: async () =>
      file ? uploadPreviewSingleAsset(projectId, kind, file) : undefined,
    ...callbacks,
  });

export const useRemovePreviewAsset = (
  projectId: string,
  callbacks: {
    onSuccess: (
      result: Awaited<ReturnType<typeof removePreviewAsset>>,
      kind: PreviewSingleAssetKind,
    ) => void;
    onError: (error: Error) => void;
  },
) =>
  useMutation({
    mutationFn: (kind: PreviewSingleAssetKind) =>
      removePreviewAsset(projectId, kind),
    ...callbacks,
  });
