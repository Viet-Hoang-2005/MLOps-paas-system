import { useTranslation } from "react-i18next";
import { formatDateTime, formatNumber } from "@/shared/i18n/formatters";
import { useQuery } from "@tanstack/react-query";
import { experimentsApi } from "@/features/experiments/api/experimentsApi";
import { experimentsQueryKeys } from "@/features/experiments/queryKeys";

export function useResilience(params: URLSearchParams) {
  const filters: Record<string, string> = {};
  for (const key of [
    "scenario",
    "variant",
    "outcome",
    "project_id",
    "from",
    "to",
  ]) {
    const value = params.get(key);
    if (value) filters[key] = value;
  }
  return useQuery({
    queryKey: experimentsQueryKeys.resilience(filters),
    queryFn: ({ signal }) => experimentsApi.resilience(filters, signal),
  });
}

export function useResilienceRun(id: string) {
  return useQuery({
    queryKey: experimentsQueryKeys.resilienceRun(id),
    queryFn: ({ signal }) => experimentsApi.resilienceRun(id, signal),
  });
}

export function useEvidenceFormat() {
  const { t, i18n } = useTranslation("experiments");
  function seconds(value: number | null, reason?: string) {
    return value === null
      ? [t("resilience.na"), reason].filter(Boolean).join(" · ")
      : t("resilience.seconds", {
          value: formatNumber(value, i18n.language, {
            maximumFractionDigits: 6,
          }),
        });
  }
  function utc(at: string) {
    return formatDateTime(at, i18n.language, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
      hourCycle: "h23",
      timeZone: "UTC",
    });
  }
  return { seconds, utc };
}
