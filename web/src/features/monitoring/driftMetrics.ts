import type { DriftMonitoringResult } from "@/features/monitoring/types";

export interface DriftRunSummary {
  totalRuns: number;
  evaluatedRuns: number;
  driftDetectedRuns: number;
  healthyRuns: number;
  driftRate: number | null;
}

export function summarizeDriftRuns(
  runs?: DriftMonitoringResult[] | null,
): DriftRunSummary {
  const list = runs ?? [];
  const evaluated = list.filter(
    (run) => run.status === "completed" && typeof run.has_drift === "boolean",
  );
  const driftDetectedRuns = evaluated.filter((run) => run.has_drift).length;
  const healthyRuns = evaluated.length - driftDetectedRuns;
  const driftRate =
    evaluated.length > 0 ? (driftDetectedRuns / evaluated.length) * 100 : null;

  return {
    totalRuns: list.length,
    evaluatedRuns: evaluated.length,
    driftDetectedRuns,
    healthyRuns,
    driftRate,
  };
}
