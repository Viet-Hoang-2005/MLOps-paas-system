import type { ResourceId } from "@/shared/types";
export interface ModelPredictionResponse {
  success: boolean;
  prediction_id?: string;
  id?: string;
  prediction: unknown;
  confidence: number | null;
  tenant_id: ResourceId;
  model_version_id: ResourceId;
}

export interface MetricSeries {
  values: Array<[number, string]>;
}

export interface RuntimeMetricsResponse {
  mode: "realtime" | "history";
  status: "available" | "unavailable" | "no_data";
  deployment_id: string | null;
  series?: Partial<Record<"cpu" | "memory" | "requests", MetricSeries[]>>;
  snapshot?: {
    timestamp: number;
    cpu: number | null;
    memory: number | null;
    request_counter: { count: number; generation: string } | null;
  } | null;
}
