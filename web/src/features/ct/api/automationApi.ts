import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type {
  CandidateAction,
  CandidateView,
  FrozenRecipe,
  RecipeCatalog,
  RecipeDocument,
  RecipeDryRunResponse,
  RecipeValidationResponse,
  ReplayReportView,
} from "@/features/ct/workspaceTypes";

const recipes = (id: string) =>
  controlPlaneURL(`/projects/${id}/ct/configurations/recipes/`);
const replay = (id: string) => controlPlaneURL(`/experiments/replays/${id}/`);

export const automationApi = {
  recipes: async (id: string, signal: AbortSignal) =>
    (await apiClient.get<RecipeCatalog>(recipes(id), { signal })).data,
  freeze: async (id: string, recipe?: RecipeDocument) =>
    (await apiClient.post<FrozenRecipe>(recipes(id), recipe ?? {})).data,
  deleteRecipe: async (id: string, recipeId: string) => {
    await apiClient.delete(`${recipes(id)}${recipeId}/`);
  },
  renameRecipe: async (
    id: string,
    recipeId: string,
    displayName: string | null,
  ) =>
    (
      await apiClient.patch<FrozenRecipe>(`${recipes(id)}${recipeId}/metadata/`, {
        display_name: displayName,
      })
    ).data,
  validateRecipe: async (
    id: string,
    document?: RecipeDocument,
    datasetId?: string | null,
  ) =>
    (
      await apiClient.post<RecipeValidationResponse>(`${recipes(id)}validate/`, {
        document: document ?? {},
        ...(datasetId ? { dataset_id: datasetId } : {}),
      })
    ).data,
  dryRunRecipe: async (
    id: string,
    datasetId: string,
    document?: RecipeDocument,
  ) =>
    (
      await apiClient.post<RecipeDryRunResponse>(`${recipes(id)}dry-run/`, {
        dataset_id: datasetId,
        ...(document ? { document } : {}),
      })
    ).data,
  candidate: async (id: string, signal: AbortSignal) =>
    (
      await apiClient.get<CandidateView | null>(`${replay(id)}candidate/`, {
        signal,
      })
    ).data,
  command: async (id: string, action: CandidateAction, runId: string) =>
    (
      await apiClient.post<CandidateView>(`${replay(id)}${action}/`, {
        run_id: runId,
      })
    ).data,
  report: async (id: string, signal: AbortSignal) =>
    (await apiClient.get<ReplayReportView>(`${replay(id)}report/`, { signal }))
      .data,
  download: async (id: string, format: "json" | "csv") =>
    (
      await apiClient.get<Blob>(`${replay(id)}report/`, {
        params: { download: format },
        responseType: "blob",
      })
    ).data,
};
