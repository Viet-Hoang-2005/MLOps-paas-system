export interface ResilienceRun {
  id: string;
  project_id: string;
  scenario: number;
  variant: string;
  seed: number;
  revision: string;
  warmup: boolean;
  attempt: number;
  logical_jobs: number;
  outcome: "passed" | "failed" | "timeout";
  reason: string;
  injected_at: string | null;
  detected_at: string | null;
  restored_at: string | null;
  recovered_at: string | null;
  detection_seconds: number | null;
  recovery_seconds: number | null;
  impact_seconds: number | null;
  predict_interruption_seconds: number | null;
  handling_seconds: number | null;
  invariants: Record<string, boolean>;
  invariant_reasons: Record<string, string>;
}

export interface ResilienceDetail extends ResilienceRun {
  business_ids: Record<string, string>;
  timeline: { step: string; at: string }[];
  probes: {
    at: string;
    ok: boolean;
    version: string | null;
    latency_ms: number;
  }[];
  log_refs: string[];
  probe_seconds: number;
  grafana_range: { from: number; to: number };
}

export interface ResilienceResults {
  runs: ResilienceRun[];
  aggregates: {
    scenario: number;
    variant: string;
    n: number;
    valid_samples: number;
    timeouts: number;
    failures: number;
    invariant_violations: number;
    median_seconds: number | null;
    p95_seconds: number | null;
  }[];
}

interface ReplaySource {
  id: string;
  project_id: string;
  project_name: string;
  episode_key: string;
  model: string;
  scenario: string;
  variant: string;
  seed: number;
  checksum: string;
  total_windows: number;
  policy_version: number;
  source_kind: string;
}

export interface ReplayBundle extends ReplaySource {
  issues: string[];
}

export type ReplayMode = "step" | "continuous";
export const replayActions = [
  "start",
  "pause",
  "resume",
  "advance",
  "stop",
] as const;
export type ReplayAction = (typeof replayActions)[number];

export interface ReplaySession extends ReplaySource {
  display_name?: string;
  is_default_name?: boolean;
  bundle_id: string;
  mode: ReplayMode;
  state:
    | "ready"
    | "running"
    | "pausing"
    | "paused"
    | "stopping"
    | "stopped"
    | "completed"
    | "failed";
  version: number;
  cursor: number;
  allowed_actions: string[];
  wait_reason: string | null;
  error: string | null;
  deadline_at: string | null;
  window_id: string | null;
  run_id: string | null;
}

export interface ReplayCatalog {
  bundles: ReplayBundle[];
  sessions: ReplaySession[];
}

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
  expected_seeds: number[];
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

export interface Candidate {
  source: "offline_candidate" | "executed";
  version: string;
  measured_at: string;
  future: { ordinal: number; error: number | null }[];
  metric: "average_precision" | "balanced_accuracy";
  delta: number | null;
  verdict: "pass" | "fail";
  reason: string;
  steps: {
    trigger: number;
    train: number;
    verdict: number;
    promote: number | null;
  };
  recovery: {
    degraded: number;
    recovered: number;
    censored_at_end: number;
    segments: {
      onset: number;
      recovery: number | null;
      status: string;
      windows: number | null;
      replay_seconds: number | null;
      wall_seconds: number | null;
    }[];
  };
}

export interface Subgroup {
  source: string;
  attribute: string;
  group: string;
  n: number;
  metric: string;
  champion: number | null;
  candidate: number | null;
  status: string;
  small_n_threshold: number | null;
  threshold_source: string | null;
}

export interface Ablation {
  model: string;
  scenario: string;
  variant: string;
  ablation: string;
  source: string;
  metric: Metric;
  paired_seeds: number[];
  full: number | null;
  ablated: number | null;
  difference: number | null;
  status: string;
}

export interface Cell extends CellKey {
  source?: string;
  candidate?: Candidate | null;
  subgroups?: Subgroup[];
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

export interface GateRate {
  model: string;
  source: string;
  total: number;
  failed: number;
  rejection_rate: number;
  reasons: Record<string, number>;
}
export interface BenchmarkResults {
  gate_rates?: GateRate[];
  benchmark: Benchmark;
  cells: Cell[];
  paired: Pair[];
  ablations?: Ablation[];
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

export interface ResilienceApprovedVariant {
  variant: string;
  group: number;
  kind: "mttr" | "invariant";
  requires_cluster: boolean;
  available: boolean;
  fault: string;
}

export interface ResilienceExecution {
  id: string;
  project_id: string;
  project_name: string;
  operator_email: string;
  variant: string;
  seed: number;
  revision: string;
  warmup: boolean;
  state: "queued" | "running" | "stopping" | "completed" | "failed" | "stopped";
  stop_requested: boolean;
  stop_requested_at: string | null;
  cleanup_verified: boolean;
  cleanup_confirmed_by: string | null;
  cleanup_confirmed_at: string | null;
  cleanup_note: string;
  result_run_id: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface ResilienceOperatorOverview {
  enabled: boolean;
  target_projects: { id: string; name: string }[];
  approved_variants: ResilienceApprovedVariant[];
  executions: ResilienceExecution[];
}
