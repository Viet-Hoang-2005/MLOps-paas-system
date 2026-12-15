import { formatNumber } from "@/shared/i18n/formatters";
import type { Cell, Metric } from "./types";

export function numberText(
  value: number | null,
  language: string,
  missing: string,
  signed = false,
) {
  return value === null
    ? missing
    : formatNumber(value, language, {
        maximumFractionDigits: 6,
        signDisplay: signed ? "exceptZero" : "auto",
      });
}

export function cellValue(
  cell: Cell,
  key: Metric | "train" | "promote",
  language: string,
  missing: string,
) {
  const candidate = measured(cell);
  if (candidate && (key === "train" || key === "promote"))
    return numberText(candidate.steps[key] === null ? 0 : 1, language, missing);
  const value = cell[key];
  if (
    key !== "detection_rate" &&
    key !== "missed_degradation_rate" &&
    key !== "false_trigger_rate"
  )
    return numberText(value, language, missing);
  const falseTrigger = key === "false_trigger_rate";
  const denominator = falseTrigger
    ? cell.stable_windows
    : cell.degraded_segments;
  const numerator = falseTrigger
    ? cell.false_trigger_windows
    : key === "detection_rate"
      ? cell.detected_segments
      : cell.degraded_segments - cell.detected_segments;
  const rate =
    value === null || !denominator
      ? missing
      : formatNumber(value, language, {
          style: "percent",
          maximumFractionDigits: 4,
        });
  return `${rate} (${numerator}/${denominator})`;
}

export function policyName(policy: string, ablation: string | null) {
  return ablation ? policy + " · " + ablation : policy;
}

export function measured(cell: Cell) {
  const source = cell.candidate?.source;
  return (source === "executed" || source === "offline_candidate") &&
    cell.source === source
    ? cell.candidate
    : null;
}
