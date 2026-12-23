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
import { Table } from "@/shared/components/data-display/Table";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { ReplayDetails, ReplayError } from "./ReplayDetails";

const sessionTones = {
  ready: "neutral",
  running: "info",
  paused: "warning",
  pausing: "warning",
  stopping: "warning",
  stopped: "neutral",
  completed: "success",
  failed: "danger",
} as const;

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
    <Stack gap="group">
      {(catalog.bundles.length > 0 || catalog.sessions.length === 0) && (
        <>
          <Title title={t("replay.title")} />
          {catalog.bundles.length ? (
            <CreateReplay bundles={catalog.bundles} />
          ) : (
            <Placeholder compact title={t("replay.empty")} />
          )}
        </>
      )}
      <Title title={t("replay.sessions")} />
      {catalog.sessions.length ? (
        <Table
          data={catalog.sessions}
          getRowId={(row) => row.id}
          pageSize={10}
          columns={[
            {
              id: "project_model",
              header: t("replay.projectModel"),
              accessorFn: (s) =>
                `${s.project_name} · ${t("models." + s.model, { defaultValue: s.model })}`,
              cell: ({ row: { original: session } }) => (
                <Button asChild variant="link" size="inline">
                  <Link to={routes.replay(session.id)}>
                    {session.project_name} ·{" "}
                    {t("models." + session.model, {
                      defaultValue: session.model,
                    })}
                  </Link>
                </Button>
              ),
            },
            {
              id: "scenario_variant",
              header: t("replay.scenarioVariant"),
              accessorFn: (s) => `${s.scenario} · ${s.variant}`,
              cell: ({ row: { original: session } }) => (
                <span className="whitespace-nowrap">
                  {session.scenario} · {session.variant}
                </span>
              ),
            },
            {
              accessorKey: "seed",
              header: t("seed"),
              cell: ({ row: { original: session } }) => (
                <span className="font-mono whitespace-nowrap">
                  {session.seed}
                </span>
              ),
            },
            {
              accessorKey: "mode",
              header: t("replay.mode"),
              cell: ({ row: { original: session } }) => (
                <span className="whitespace-nowrap">
                  {t("replay." + session.mode)}
                </span>
              ),
            },
            {
              accessorKey: "state",
              header: t("common:fields.status"),
              cell: ({ row: { original: session } }) => (
                <Badge variant={sessionTones[session.state]}>
                  {t(`replay.state.${session.state}`)}
                </Badge>
              ),
            },
            {
              id: "progress",
              header: t("replay.progressLabel"),
              accessorFn: (s) => s.cursor,
              cell: ({ row: { original: session } }) => (
                <span className="font-mono whitespace-nowrap">
                  {session.cursor} / {session.total_windows}
                </span>
              ),
            },
          ]}
        />
      ) : (
        <Placeholder compact title={t("replay.noSessions")} />
      )}
    </Stack>
  );
}
