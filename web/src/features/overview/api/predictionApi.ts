import { inferenceClient } from "@/shared/api/inferenceClient";
import type { ModelPredictionResponse } from "@/features/overview/types";
export const predictWithModelProject = async (
  endpointUrl: string,
  features: Record<string, unknown>,
): Promise<ModelPredictionResponse> =>
  (
    await inferenceClient.post<ModelPredictionResponse>(endpointUrl, {
      features,
    })
  ).data;
