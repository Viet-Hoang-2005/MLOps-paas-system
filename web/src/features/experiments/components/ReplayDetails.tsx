import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { accessDenied } from "@/features/experiments/api/experimentsApi";
import { replayStatus } from "@/features/experiments/api/replayApi";
import type { ReplayBundle, ReplaySession } from "@/features/experiments/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { Divider } from "@/shared/components/ui/Divider";
import { formatNumber } from "@/shared/i18n/formatters";

export function ReplayError({
  error,
  retry,
}: {
  error: Error;
  retry?: () => void;
}) {
  const { t } = useTranslation("experiments");
  const status = replayStatus(error);
  if (accessDenied(error) || status === 404 || retry)
    return (
      <Placeholder
        compact
        variant="error"
        title={
          accessDenied(error)
            ? t("replay.denied")
            : status === 404
              ? t("replay.missing")
              : t("replay.failed")
        }
        onRetry={accessDenied(error) || status === 404 ? undefined : retry}
      />
    );
  if (status === 409)
    return (
      <Callout
        variant="warning"
        title={t("replay.conflict")}
        description={getApiErrorMessage(error, "")}
      />
    );
  return (
    <Callout
      variant="danger"
      description={
        status && status < 500 && status !== 408
          ? getApiErrorMessage(error, t("replay.rejected"))
          : t("replay.unknown")
      }
    />
  );
}

const tones = {
  ready: "neutral",
  running: "info",
  paused: "warning",
  pausing: "warning",
  stopping: "warning",
  stopped: "neutral",
  completed: "success",
  failed: "danger",
} as const;

export function ReplayStatus({ session }: { session: ReplaySession }) {
  const { t, i18n } = useTranslation("experiments");
  return (
    <div className="flex flex-wrap items-center gap-3 tabular-nums">
      <Badge variant={tones[session.state]}>
        {t(`replay.state.${session.state}`)}
      </Badge>
      <span className="text-style-body-strong text-color-foreground">
        {t("replay.progress", {
          done: formatNumber(session.cursor, i18n.language),
          total: formatNumber(session.total_windows, i18n.language),
        })}
      </span>
    </div>
  );
}

export function ReplayDetails({
  source,
}: {
  source: ReplayBundle | ReplaySession;
}) {
  const { t, i18n } = useTranslation("experiments");
  const session = "bundle_id" in source ? source : undefined;
  const bundleId = session?.bundle_id ?? source.id;
  function ct(tab: string, id?: string) {
    const params = new URLSearchParams({
      episode_key: source.episode_key,
      tab,
    });
    if (id) params.set("id", id);
    return routes.projectCt(source.project_id) + "?" + params.toString();
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant={source.source_kind === "fixture" ? "warning" : "info"}>
          {t("source." + source.source_kind, {
            defaultValue: source.source_kind,
          })}
        </Badge>
        <Button variant="link" size="inline" asChild>
          <Link to={ct("overview")}>{t("replay.overview")}</Link>
        </Button>
        {session?.window_id && (
          <Button variant="link" size="inline" asChild>
            <Link to={ct("windows", session.window_id)}>
              {t("replay.window")}
            </Link>
          </Button>
        )}
        {session?.run_id && (
          <Button variant="link" size="inline" asChild>
            <Link to={ct("runs", session.run_id)}>{t("run")}</Link>
          </Button>
        )}
      </div>
      <Divider />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <InfoItem
          label={t("model")}
          value={t("models." + source.model, { defaultValue: source.model })}
          valueClassName="text-style-body-strong"
        />
        <InfoItem
          label={t("scenario")}
          value={source.scenario}
          valueClassName="text-style-body-strong"
        />
        <InfoItem
          label={t("variant")}
          value={source.variant}
          valueClassName="text-style-body-strong"
        />
        <InfoItem
          label={t("seed")}
          value={source.seed}
          valueClassName="text-style-body-strong"
        />
        <InfoItem
          label={t("replay.bundle")}
          value={
            <code className="font-mono wrap-anywhere text-style-code-sm">
              {bundleId}
            </code>
          }
          valueClassName="text-style-code-sm"
        />
        <InfoItem
          label={t("episode")}
          value={
            <code className="font-mono wrap-anywhere text-style-code-sm">
              {source.episode_key}
            </code>
          }
          valueClassName="text-style-code-sm"
        />
        <InfoItem
          label={t("policy")}
          value={t("version", { version: source.policy_version })}
          valueClassName="text-style-body-strong"
        />
        <InfoItem
          label={t("replay.windows")}
          value={formatNumber(source.total_windows, i18n.language)}
          valueClassName="text-style-body-strong"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-style-caption text-color-muted-foreground">
        <span>{t("checksum")}</span>
        <code className="font-mono break-all text-style-code-sm text-color-foreground">
          {source.checksum}
        </code>
        <CopyButton value={source.checksum} className="h-6 w-6" />
      </div>
    </>
  );
}
