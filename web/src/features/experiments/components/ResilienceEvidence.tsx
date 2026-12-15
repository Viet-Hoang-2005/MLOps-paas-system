import { useTranslation } from "react-i18next";
import { Badge } from "@/shared/components/ui/Badge";
import type { ResilienceRun } from "@/features/experiments/types";

export function Outcome({ run }: { run: ResilienceRun }) {
  const { t } = useTranslation("experiments");
  const tones = {
    passed: "success",
    failed: "danger",
    timeout: "warning",
  } as const;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={tones[run.outcome]}>
        {t("resilience." + run.outcome)}
      </Badge>
      {run.warmup && <Badge>{t("resilience.warmup")}</Badge>}
      {run.reason && (
        <span className="break-all text-style-caption text-color-muted-foreground">
          {run.reason}
        </span>
      )}
    </div>
  );
}
