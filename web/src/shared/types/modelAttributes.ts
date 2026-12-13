export interface ModelInsightItem {
  name: string;
  value: number;
  abs_value?: number;
  class_name?: string;
  rank?: number;
}

export interface ModelInsightsSummary {
  schema_version?: string;
  kind?: string;
  source?: string;
  feature_count?: number;
  items?: ModelInsightItem[];
}

export interface ModelLabelMappingData {
  filename: string;
  mapping: Record<string, unknown> | unknown[];
}

export interface ModelInputSchemaData {
  filename: string;
  schema: unknown;
}

export interface ModelArtifactSummary {
  kind: string;
  name: string;
  size_bytes: number;
}

export interface ModelAttributesResponse {
  metrics: Record<string, unknown> | null;
  params: Record<string, unknown> | null;
  insights: ModelInsightsSummary | null;
  model_insights?: ModelInsightsSummary | null;
  feature_importance?: ModelInsightsSummary | null;
  label_mapping: ModelLabelMappingData | null;
  input_schema: ModelInputSchemaData | null;
  artifacts: ModelArtifactSummary[];
  summary_sources?: {
    metrics: Record<string, "registered" | "supplemental">;
    params: Record<string, "registered" | "supplemental">;
    model_insights?: "registered" | "supplemental" | null;
    feature_importance?: "registered" | "supplemental" | null;
  };
  supplemental_summaries?: Record<string, unknown>;
}
