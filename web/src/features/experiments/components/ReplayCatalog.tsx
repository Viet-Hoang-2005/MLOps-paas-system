import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { useReplayCommand } from "@/features/experiments/hooks/useReplays";
import type {
  ReplayBundle,
  ReplayCatalog,
  ReplaySession,
} from "@/features/experiments/types";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { ReplayDetails, ReplayError, ReplayStatus } from "./ReplayDetails";

function describe(source: ReplayBundle | ReplaySession) {
  return [
    source.scenario,
    source.variant,
    source.seed,
    source.episode_key,
  ].join(" · ");
}

function CreateReplay({ bundles }: { bundles: ReplayBundle[] }) {
  const { t } = useTranslation("experiments");
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const command = useReplayCommand();
  const projects = new Map(bundles.map((b) => [b.project_id, b.project_name]));
  const project = params.get("project") ?? "";
  const choices = bundles.filter((b) => b.project_id === project);
  const bundle = choices.find((b) => b.id === params.get("bundle"));
  const mode = params.get("mode") === "continuous" ? "continuous" : "step";
  function change(key: string, value: string) {
    command.reset();
    const next = new URLSearchParams(params);
    next.set(key, value);
    if (key === "project") next.delete("bundle");
    setParams(next, { replace: true });
  }
  return (
    <Card padding="md" className="flex flex-col gap-section">
      <div className="grid gap-3 md:grid-cols-[1fr_2fr_1fr]">
        <Select
          size="lg"
          label={t("replay.project")}
          placeholder={t("replay.chooseProject")}
          wrapperClassName="min-w-0"
          disabled={command.isPending}
          value={project}
          onChange={(value) => change("project", value)}
          options={Array.from(projects, ([value, label]) => ({ value, label }))}
        />
        <Select
          size="lg"
          label={t("replay.bundle")}
          placeholder={t("replay.chooseBundle")}
          wrapperClassName="min-w-0"
          disabled={!choices.length || command.isPending}
          value={bundle?.id ?? ""}
          onChange={(value) => change("bundle", value)}
          options={choices.map((b) => ({
            value: b.id,
            label: describe(b) + " · " + b.id,
          }))}
        />
        <Select
          size="lg"
          label={t("replay.mode")}
          disabled={command.isPending}
          wrapperClassName="min-w-0"
          value={mode}
          onChange={(value) => change("mode", value)}
          options={["step", "continuous"].map((value) => ({
            value,
            label: t("replay." + value),
          }))}
        />
      </div>
      {bundle && (
        <>
          <ReplayDetails source={bundle} />
          {bundle.issues.length > 0 && (
            <Callout
              variant="warning"
              title={t("replay.blocked")}
              description={bundle.issues.join(" ")}
            />
          )}
        </>
      )}
      {command.error && <ReplayError error={command.error} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          size="md"
          loading={command.isPending}
          disabled={!bundle || !!bundle.issues.length}
          onClick={() =>
            bundle &&
            command.mutate(
              { bundle, mode },
              {
                onSuccess: (session) =>
                  void navigate(routes.replay(session.id)),
              },
            )
          }
        >
          {t("replay.create")}
        </Button>
        {bundle && !bundle.issues.length && (
          <Badge variant="success">{t("replay.ready")}</Badge>
        )}
      </div>
    </Card>
  );
}

export function ReplayCatalogSection({ catalog }: { catalog: ReplayCatalog }) {
  const { t } = useTranslation("experiments");
  return (
    <div className="flex flex-col gap-section">
      <Title title={t("replay.title")} className="mb-0" />
      {catalog.bundles.length ? (
        <CreateReplay bundles={catalog.bundles} />
      ) : (
        <Placeholder compact title={t("replay.empty")} />
      )}
      <Title title={t("replay.sessions")} className="mb-0" />
      {catalog.sessions.length ? (
        <Card padding="none">
          <ul className="divide-y divide-border">
            {catalog.sessions.map((session) => (
              <li key={session.id}>
                <Link
                  to={routes.replay(session.id)}
                  className="flex flex-wrap items-center justify-between gap-3 p-4 transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <div className="flex flex-col min-w-0 gap-tight wrap-anywhere">
                    <p className="text-style-body-strong text-color-primary underline underline-offset-4">
                      {session.project_name} ·{" "}
                      {t("models." + session.model, {
                        defaultValue: session.model,
                      })}
                    </p>
                    <p className="text-style-caption text-color-muted-foreground">
                      {describe(session)} · {t("replay." + session.mode)}
                    </p>
                  </div>
                  <ReplayStatus session={session} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Placeholder compact title={t("replay.noSessions")} />
      )}
    </div>
  );
}
