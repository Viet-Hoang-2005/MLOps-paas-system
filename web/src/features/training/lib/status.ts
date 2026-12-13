export type TrainingStatusTone =
  | "success"
  | "primary"
  | "info"
  | "warning"
  | "danger"
  | "neutral";

export function getJobStatusVariant(status: string): TrainingStatusTone {
  switch (status) {
    case "completed":
      return "success";
    case "failed":
      return "danger";
    case "running":
    case "uploading":
      return "primary";
    case "cancelling":
    case "cancelled":
      return "warning";
    case "pending":
    case "queued":
      return "info";
    default:
      return "neutral";
  }
}
