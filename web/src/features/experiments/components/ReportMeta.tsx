import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Badge } from "@/shared/components/ui/Badge";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { getApiErrorMessage } from "@/shared/api/errors";
import { accessDenied } from "@/features/experiments/api/experimentsApi";
import type { Benchmark } from "@/features/experiments/types";

export function ReportError({
  error,
  retry,
  title,
}: {
  error: Error;
  retry: () => void;
  title?: string;
}) {
  const { t } = useTranslation("experiments");
  return accessDenied(error) ? (
    <Placeholder variant="error" title={t("denied")} />
  ) : (
    <Placeholder
      variant="error"
      title={title ?? t("failed")}
      description={getApiErrorMessage(error, "")}
      onRetry={retry}
    />
  );
}

export function ReportChecksum({ checksum }: { checksum: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-surface border border-border bg-muted px-2.5 py-0.5 text-style-caption font-normal text-color-muted-foreground">
      <code
        title={checksum}
        className="font-mono text-style-code-sm text-color-foreground"
      >
        {checksum.slice(0, 7)}
      </code>
      <CopyButton value={checksum} className="h-5 w-5 shrink-0" />
    </span>
  );
}

export function ReportMeta({ report }: { report: Benchmark }) {
  const { t } = useTranslation("experiments");
  const missing = report.missing_seeds;
  const done = report.expected_seeds.length - missing.length;
  const total = report.expected_seeds.length;

  return (
    <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-4">
      <InfoItem
        label={t("ui.benchmarkColumns.source")}
        value={t(`source.${report.source_kind}`)}
      />

      <InfoItem label={t("ui.benchmarkColumns.coverage")}>
        <div className="flex flex-wrap items-center gap-inline">
          {total > 0 ? (
            <Badge variant={missing.length === 0 ? "success" : "warning"}>
              {t("coverage", { done, total })}
            </Badge>
          ) : (
            <span>—</span>
          )}
          {missing.length > 0 && (
            <span className="inline-flex items-center gap-1 text-style-caption text-color-warning">
              <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>
                {t(
                  report.source_kind === "pilot" ? "missingPilot" : "missing",
                  { seeds: missing.join(", ") },
                )}
              </span>
            </span>
          )}
        </div>
      </InfoItem>

      <InfoItem
        label={t("ui.benchmarkColumns.version")}
        value={`v${report.version}`}
        valueClassName="font-mono"
      />

      <InfoItem
        label={t("ui.benchmarkColumns.seeds")}
        value={report.seeds_present.join(", ") || "—"}
        valueClassName="font-mono"
      />
    </div>
  );
}
