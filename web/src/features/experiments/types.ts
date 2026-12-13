export interface Benchmark {
  id: string;
  name: string;
  source_kind: "fixture" | "pilot" | "benchmark" | "real_pipeline";
  version: number;
  checksum: string;
  schema_version: number;
  created_at: string;
  imported_at: string;
  models: string[];
  scenarios: string[];
  policies: string[];
  variants: string[];
  seeds_present: number[];
  expected_seeds: [2101, 2102, 2103];
  missing_seeds: number[];
}

interface CellKey {
  scope: string;
  model: string;
  scenario: string;
  variant: string;
  ablation: string | null;
  episode: string;
  seed: number;
  policy: string;
}

export interface BlockedCell extends CellKey {
  status: "BLOCKED";
  reason: string;
}

export interface Cell extends CellKey {
  cell_id: string;
  manifest_sha256: string;
  design_sha256: string;
  status: "COMPLETED";
  degraded_segments: number;
  detected_segments: number;
  detection_rate: number | null;
  missed_degradation_rate: number | null;
  stable_windows: number;
  false_trigger_windows: number;
  false_trigger_rate: number | null;
  triggers: number;
  ready_for_retrain: number;
  train: number;
  gate_failed: number;
  promote: number;
  cbpe_mae: number | null;
  atc_mae: number | null;
  verify_opened: number;
  verify_positives: number;
  train_opened: number;
  train_positives: number;
  gate_opened: number;
  gate_positives: number;
  primary: number | null;
  brier: number | null;
  evaluation_wall_seconds: number | null;
}

export const metrics = [
  "detection_rate",
  "missed_degradation_rate",
  "false_trigger_rate",
  "cbpe_mae",
  "atc_mae",
  "primary",
  "verify_opened",
  "train_opened",
  "gate_opened",
  "triggers",
  "ready_for_retrain",
] as const;
export type Metric = (typeof metrics)[number];

export interface Pair extends Pick<
  CellKey,
  "scope" | "model" | "scenario" | "variant" | "ablation"
> {
  comparison: string;
  metric: Metric;
  paired_seeds: number[];
  mean_b4_minus_comparison: number;
  sd_b4_minus_comparison: number | null;
}

export interface BenchmarkResults {
  benchmark: Benchmark;
  cells: Cell[];
  paired: Pair[];
  blocked: BlockedCell[];
  filters: Filters;
}
export type Filters = Partial<
  Pick<
    CellKey,
    "model" | "scenario" | "variant" | "seed" | "policy" | "ablation"
  >
>;
export interface CellDetail {
  cell: Cell;
  timeline: {
    ordinal: number;
    rows: number;
    positives: number;
    stressed_rows: number;
    harm: boolean;
    error: number | null;
    primary: number | null;
    brier: number | null;
    cbpe: number | null;
    atc: number | null;
  }[];
  ct_run_url: string | null;
}
