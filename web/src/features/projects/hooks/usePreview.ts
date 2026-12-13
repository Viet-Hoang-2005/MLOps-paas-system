import { projectQueryKeys } from "@/features/projects/queryKeys";
import { useQuery } from "@tanstack/react-query";
import { getPreview } from "@/features/projects/api/previewApi";

export const usePreview = (id?: string) =>
  useQuery({
    queryKey: projectQueryKeys.preview(id ?? ""),
    queryFn: () => getPreview(id!),
    enabled: Boolean(id),
  });
