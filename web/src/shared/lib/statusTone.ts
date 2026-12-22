import type { BadgeVariant } from "@/shared/components/ui/Badge";

export type SemanticStatus =
  | "draft"
  | "pending"
  | "queued"
  | "running"
  | "building"
  | "deploying"
  | "registering"
  | "healthy"
  | "succeeded"
  | "completed"
  | "ready"
  | "registered"
  | "active"
  | "stopped"
  | "cancelled"
  | "degraded"
  | "deleting"
  | "failed"
  | "delete_failed"
  | "unhealthy"
  | "unknown";

const STATUS_TONE_MAP: Record<string, BadgeVariant> = {
  draft: "neutral",
  pending: "neutral",
  stopped: "neutral",
  cancelled: "neutral",
  unknown: "neutral",
  queued: "info",
  running: "info",
  building: "info",
  deploying: "info",
  registering: "info",
  healthy: "success",
  succeeded: "success",
  completed: "success",
  ready: "success",
  registered: "success",
  active: "success",
  degraded: "warning",
  deleting: "warning",
  failed: "danger",
  delete_failed: "danger",
  unhealthy: "danger",
};

export function statusTone(status?: string | null): BadgeVariant {
  if (!status) return "neutral";
  return STATUS_TONE_MAP[status.toLowerCase()] ?? "neutral";
}
