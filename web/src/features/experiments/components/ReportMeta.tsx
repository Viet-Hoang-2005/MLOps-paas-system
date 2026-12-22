import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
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

export function ReportMeta({ report }: { report: Benchmark }) {
  const { t } = useTranslation("experiments");
  const missing = report.missing_seeds;
  return (
    <div className="flex flex-col gap-inline">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Badge variant={report.source_kind === "fixture" ? "warning" : "info"}>
          {t(`source.${report.source_kind}`)}
        </Badge>
        <span>{t("version", { version: report.version })}</span>
        <span>
          {t("seeds", { seeds: report.seeds_present.join(", ") || "—" })}
        </span>
        {missing.length < report.expected_seeds.length && (
          <span>
            {t("coverage", {
              done: report.expected_seeds.length - missing.length,
              total: report.expected_seeds.length,
            })}
          </span>
        )}
        {missing.length > 0 && (
          <span className="inline-flex items-center gap-2 text-style-body-strong">
            <TriangleAlert
              aria-hidden="true"
              className="size-4 shrink-0 text-color-warning"
            />
            {t(report.source_kind === "pilot" ? "missingPilot" : "missing", {
              seeds: missing.join(", "),
            })}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-style-caption text-color-muted-foreground">
        <span>{t("checksum")}</span>
        <code className="font-mono break-all text-style-code-sm text-color-foreground">
          {report.checksum}
        </code>
        <CopyButton value={report.checksum} className="h-6 w-6" />
      </div>
    </div>
  );
}
