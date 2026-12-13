import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { accessDenied } from "@/features/experiments/api/experimentsApi";
import { replayStatus } from "@/features/experiments/api/replayApi";
import type { ReplayBundle, ReplaySession } from "@/features/experiments/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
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
      <span className="text-style-body-strong">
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
      <dl className="grid grid-cols-2 gap-3 border-t border-border pt-4 text-style-body sm:grid-cols-4">
        {[
          [
            t("model"),
            t("models." + source.model, { defaultValue: source.model }),
          ],
          [t("scenario"), source.scenario],
          [t("variant"), source.variant],
          [t("seed"), source.seed],
          [t("replay.bundle"), session?.bundle_id ?? source.id],
          [t("episode"), source.episode_key],
          [t("policy"), t("version", { version: source.policy_version })],
          [
            t("replay.windows"),
            formatNumber(source.total_windows, i18n.language),
          ],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-color-muted-foreground">{label}</dt>
            <dd className="mt-1 text-style-body-strong wrap-anywhere">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-style-caption text-color-muted-foreground">
        {t("checksum")}{" "}
        <code className="break-all text-style-code-sm">{source.checksum}</code>
      </p>
    </>
  );
}
