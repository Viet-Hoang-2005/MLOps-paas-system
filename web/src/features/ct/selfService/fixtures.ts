import type {
  ConfigRevision,
  DatasetView,
  DatasetDocument,
  DatasetRowError,
  VersionFeatureSchema,
  DatasetUploadCreateRequest,
} from "./types";

// Bank Marketing examples from common/contracts/examples/v1/dto/valid.json.
export const published: ConfigRevision = {
  id: "00000100-0000-4000-8000-000000000100",
  project_id: "00000200-0000-4000-8000-000000000200",
  revision: 2,
  version: 3,
  state: "published",
  parent_revision_id: "00000101-0000-4000-8000-000000000101",
  checksum: "0000000000000000000000000000000000000000000000000000000000000009",
  baseline: "ready",
  immutable: true,
  document: {
    kind: "ct.policy",
    schema_version: 1,
    title: "Bank Marketing B4 replay",
    description: "B4 policy sized for an 11% positive rate.",
    template: "b4",
    mode: "replay",
    seed: 445,
    bindings: {
      champion_version_id: "00000031-0000-4000-8000-000000000031",
      dataset_id: "00000032-0000-4000-8000-000000000032",
      recipe_id: "00000033-0000-4000-8000-000000000033",
    },
    window: { size_rows: 500, grace_seconds: 0 },
    audit: { every_n_windows: 3, first_round_rows: 96, second_round_rows: 128 },
    thresholds: {
      delta_keep: 0.02,
      delta_harm: 0.06,
      tau_disagree: 0.05,
      min_positive_labels: 1,
    },
    retrain: { min_rows: 200, min_positives: 20 },
    gate: {
      metric: "average_precision",
      min_rows: 300,
      min_positives: 25,
      minimum_primary_improvement: 0.01,
      historical_max_primary_loss: 0.01,
      historical_max_recall_loss: 0.03,
      historical_max_brier_increase: 0.01,
    },
    label_budget: {
      pool_percent: { gate: 20, train: 20, verify: 60 },
      collection_percent: 110,
      quota: { mode: "auto" },
    },
    run_limits: { deadline_at: null, max_wall_seconds: 86400 },
    compute_budget: { max_training_jobs: 1, max_vcpu_seconds: 7200 },
    cutover: { mode: "stop_at_candidate" },
  },
  created_at: "2026-12-16T08:00:00Z",
  updated_at: "2026-12-16T08:30:00Z",
  published_at: "2026-12-16T08:30:00Z",
};
export const mapping: DatasetDocument = {
  kind: "dataset",
  schema_version: 1,
  title: "Bank Marketing, term deposit 2008-2010",
  description:
    "UCI Bank Marketing bank-additional-full, CC BY 4.0. duration is ignored: known only after the call.",
  source: {
    type: "upload",
    upload_session_id: "00003001-0000-4000-8000-000000003001",
  },
  format: { delimiter: ";", encoding: "utf-8", header: true },
  columns: {
    sample_id: { mode: "row_number" },
    group_id: { mode: "none" },
    label: { name: "y", positive: "yes", negative: "no" },
    features: {
      order: [
        "age",
        "job",
        "marital",
        "education",
        "default",
        "housing",
        "loan",
        "contact",
        "month",
        "day_of_week",
        "campaign",
        "pdays",
        "previous",
        "poutcome",
        "emp.var.rate",
        "cons.price.idx",
        "cons.conf.idx",
        "euribor3m",
        "nr.employed",
      ],
      numeric: [
        "age",
        "campaign",
        "pdays",
        "previous",
        "emp.var.rate",
        "cons.price.idx",
        "cons.conf.idx",
        "euribor3m",
        "nr.employed",
      ],
      categorical: [
        "job",
        "marital",
        "education",
        "default",
        "housing",
        "loan",
        "contact",
        "month",
        "day_of_week",
        "poutcome",
      ],
    },
    ignore: ["duration"],
    event_time: { mode: "row_order" },
    label_time: { mode: "none" },
  },
  splits: [
    {
      purpose: "initial_train",
      rule: {
        type: "all",
        hash_split: {
          seed: 445,
          key: "sample_id",
          percent_from: 0,
          percent_to: 40,
        },
      },
    },
    {
      purpose: "validation",
      rule: {
        type: "all",
        hash_split: {
          seed: 445,
          key: "sample_id",
          percent_from: 40,
          percent_to: 50,
        },
      },
    },
    {
      purpose: "calibration",
      rule: {
        type: "all",
        hash_split: {
          seed: 445,
          key: "sample_id",
          percent_from: 50,
          percent_to: 60,
        },
      },
    },
    {
      purpose: "reference",
      rule: {
        type: "all",
        hash_split: {
          seed: 445,
          key: "sample_id",
          percent_from: 60,
          percent_to: 70,
        },
      },
    },
    {
      purpose: "historical_holdout",
      rule: {
        type: "all",
        hash_split: {
          seed: 445,
          key: "sample_id",
          percent_from: 70,
          percent_to: 80,
        },
      },
    },
    {
      purpose: "replay",
      rule: {
        type: "all",
        hash_split: {
          seed: 445,
          key: "sample_id",
          percent_from: 80,
          percent_to: 100,
        },
      },
    },
  ],
  limits: { max_rows: 41188, max_bytes: 8388608 },
};
const uploading: DatasetView = {
  id: "00000300-0000-4000-8000-000000000300",
  project_id: "00000200-0000-4000-8000-000000000200",
  version: 1,
  state: "uploading",
  title: "Bank Marketing",
  file_name: "bank-additional-full.csv",
  size_bytes: 5834924,
  sha256: "74adfc578bf77a7ff4bb1ba4a9f8709d9e3c6907342959c2c8416847e0afb4d8",
  rows: null,
  positive_rows: null,
  snapshot_digest: null,
  error_summary: [],
  upload: {
    method: "PUT",
    url: "https://objects.example.invalid/signed?X-Expires=900",
    expires_at: "2026-12-16T09:15:00Z",
  },
  expires_at: "2026-12-16T09:15:00Z",
  referenced_by: 0,
  created_at: "2026-12-16T09:00:00Z",
};
export const schema: VersionFeatureSchema = {
  version_id: published.document.bindings.champion_version_id!,
  version_label: "Bank Marketing · HGB v1",
  features: mapping.columns.features.order.map((name) => ({
    name,
    kind: mapping.columns.features.numeric.includes(name)
      ? "numeric"
      : "categorical",
  })),
  class_mapping: { "0": "no", "1": "yes" },
};
export interface Snapshot extends DatasetView {
  errors: DatasetRowError[];
}
export interface Workspace {
  snapshots: Snapshot[];
  revisions: ConfigRevision[];
}
export function loadWorkspace(project_id: string): Workspace {
  const ready: Snapshot = {
    ...uploading,
    id: published.document.bindings.dataset_id!,
    project_id,
    state: "ready",
    version: 3,
    rows: 41188,
    positive_rows: 4640,
    snapshot_digest: uploading.sha256,
    referenced_by: 1,
    upload: null,
    expires_at: null,
    errors: [],
  };
  return { snapshots: [ready], revisions: [{ ...published, project_id }] };
}

export function startUpload(
  project_id: string,
  request: DatasetUploadCreateRequest,
): Snapshot {
  const expires_at = new Date(Date.now() + 900000).toISOString();
  return {
    ...uploading,
    ...request,
    project_id,
    id: crypto.randomUUID(),
    title: request.file_name,
    created_at: new Date().toISOString(),
    expires_at,
    upload: { ...uploading.upload!, expires_at },
    errors: [],
  };
}

// The example URL is deliberately inert. Never send a user's file to a fixture host.
export async function putUpload(
  upload: NonNullable<DatasetView["upload"]>,
  progress: (percent: number) => void,
) {
  if (upload.method !== "PUT" || Date.parse(upload.expires_at) <= Date.now())
    throw new Error("expired");
  for (const value of [20, 50, 80, 100]) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    progress(value);
  }
}
