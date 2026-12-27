import { useMemo, useState, type FormEvent } from "react";
import { routes } from "@/app/router/paths";
import { isCtConflict } from "@/features/ct/api/ctApi";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { useConfiguration } from "@/features/ct/hooks/useCtQueries";
import type { ConfigurationInput, CtConfiguration } from "@/features/ct/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Callout } from "@/shared/components/feedback/Callout";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { Divider } from "@/shared/components/ui/Divider";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import {
  CtContent,
  CtDetailLink,
  CtMetadata,
} from "./CtContent";

const pools = ["verify", "train", "gate"] as const;

export function Configuration({ projectId }: { projectId: string }) {
  const { t, date, number } = useCtFormatters();
  const { query, save } = useConfiguration(projectId);
  const [revision, reset] = useState(0);
  const conflict = isCtConflict(save.error);
  const reload = async () => {
    const result = await query.refetch();
    if (result.isSuccess) {
      save.reset();
      reset((n) => n + 1);
    }
  };

  return (
    <CtContent query={query}>
      {(data) => {
        const { current, missing, champion_id } = data;
        return (
          <>
            <Card as="section" padding="md" className="flex flex-col gap-section">
              <Title
                title={t("configuration.current")}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={query.isFetching}
                    onClick={reload}
                    disabled={save.isPending || query.isFetching}
                  >
                    {t("configuration.reload")}
                  </Button>
                }
              />
              <CtMetadata
                fields={[
                  [
                    t("fields.champion"),
                    <span>
                      {data.champion_version && `${data.champion_version} · `}
                      <ResourceId value={champion_id} />
                    </span>,
                  ],
                  [t("overview.policy"), current ? number(data.version) : "—"],
                  [
                    t("overview.episode"),
                    current ? (
                      <CtDetailLink
                        to={`${routes.projectCt(projectId)}?${new URLSearchParams({ tab: "overview", episode_key: current.episode })}`}
                      >
                        {current.episode}
                      </CtDetailLink>
                    ) : (
                      "—"
                    ),
                  ],
                  ...(current
                    ? ([
                        [t("overview.mode"), t(`overview.${current.mode}`)],
                        [t("overview.deadline"), date(current.deadline)],
                        [
                          t("configuration.automation"),
                          current.recipe_id
                            ? t("configuration.b4")
                            : t("configuration.observe"),
                        ],
                      ] as [string, React.ReactNode][])
                    : []),
                ]}
              />
              {current && (
                <CollapsibleSection title={t("configuration.savedSettings")}>
                  <div className="flex flex-col gap-section">
                    <CtMetadata
                      fields={[
                        [
                          t("fields.champion"),
                          <ResourceId value={current.champion_id} />,
                        ],
                        [t("configuration.seed"), number(current.seed)],
                        [
                          t("configuration.window_seconds"),
                          number(current.window_seconds),
                        ],
                        [
                          t("configuration.grace_seconds"),
                          number(current.grace_seconds),
                        ],
                        ...pools.map((k): [string, string] => [
                          t(`purpose.${k}`),
                          number(current.quota[k]),
                        ]),
                      ]}
                    />
                    <ResourceFields
                      choice={current}
                      pair={current}
                      cpu={current.training_cpu_profile}
                    />
                    {current.pilot && <PilotFields choice={current} />}
                  </div>
                </CollapsibleSection>
              )}
            </Card>
            {save.isSuccess &&
              !query.error &&
              save.data.version === data.version && (
                <Callout
                  role="status"
                  variant="success"
                  title={t("configuration.saved", {
                    episode: save.data.episode,
                    version: number(data.version),
                  })}
                />
              )}
            {save.isError && (
              <Callout
                variant="danger"
                title={
                  conflict
                    ? t("configuration.conflict")
                    : t("configuration.failed")
                }
                description={getApiErrorMessage(
                  save.error,
                  t("error.description"),
                )}
              />
            )}
            {missing.length || !champion_id || !data.choices.length ? (
              <Callout
                variant="warning"
                title={t("configuration.blocked")}
                description={missing
                  .map((k) => t(`configuration.missing.${k}`))
                  .join(" ")}
              />
            ) : (
              <EpisodeForm
                key={revision}
                data={data}
                pending={save.isPending}
                conflict={conflict}
                disabled={!!query.error || query.isFetching}
                submit={(input) =>
                  save.mutate(input, { onSuccess: () => reset((n) => n + 1) })
                }
              />
            )}
          </>
        );
      }}
    </CtContent>
  );
}

function ResourceFields({
  choice,
  pair,
  cpu,
}: {
  choice: Pick<
    CtConfiguration["choices"][number],
    "calibration_version" | "bundle_id" | "lock_id"
  >;
  pair: { snapshot_id: string | null; recipe_id: string | null } | null;
  cpu: React.ReactNode;
}) {
  const { t } = useCtFormatters();
  return (
    <CtMetadata
      fields={[
        [
          t("configuration.calibration"),
          <ResourceId value={choice.calibration_version} copyable={false} />,
        ],
        [
          t("configuration.bundle"),
          <ResourceId value={choice.bundle_id} copyable={false} />,
        ],
        [
          t("configuration.lock"),
          <ResourceId value={choice.lock_id} copyable={false} />,
        ],
        [
          t("configuration.snapshot"),
          <ResourceId value={pair?.snapshot_id ?? null} copyable={false} />,
        ],
        [
          t("configuration.recipe"),
          <ResourceId value={pair?.recipe_id ?? null} copyable={false} />,
        ],
        [t("configuration.cpu"), cpu ?? "—"],
      ]}
    />
  );
}

function PilotFields({
  choice,
}: {
  choice: Pick<CtConfiguration["choices"][number], "pilot" | "threshold">;
}) {
  const { t, number, percent } = useCtFormatters();
  const p = choice.pilot;
  return (
    <CtMetadata
      fields={[
        [t("configuration.threshold"), number(choice.threshold)],
        [t("configuration.size"), number(p.window_size)],
        [
          t("configuration.split"),
          pools
            .map(
              (k) => `${t(`purpose.${k}`)} ${percent(p.pool_percent[k] / 100)}`,
            )
            .join(" · "),
        ],
        [t("configuration.audit"), number(p.audit_k)],
        [t("configuration.rounds"), `${number(p.m1)} / ${number(p.m2)}`],
        [t("evidence.minimum"), number(p.min_positive_labels)],
        [t("configuration.keep"), percent(p.delta_keep)],
        [t("evidence.delta"), percent(p.delta_harm)],
        [t("evidence.tau"), percent(p.tau_disagree)],
        [
          t("configuration.minimum"),
          `${number(p.train_rows)} / ${number(p.gate_rows)}`,
        ],
      ]}
    />
  );
}

function EpisodeForm({
  data,
  submit,
  pending,
  conflict,
  disabled,
}: {
  data: CtConfiguration;
  submit: (input: ConfigurationInput) => void;
  pending: boolean;
  conflict: boolean;
  disabled: boolean;
}) {
  const { t } = useCtFormatters();
  // A background refresh must never advance a draft's expected version.
  const [initial] = useState(data);
  const {
    current,
    choices,
    profiles,
    champion_id,
    version,
    automation_missing,
  } = initial;
  const [selected, setSelected] = useState(() =>
    Math.max(
      0,
      choices.findIndex(
        (c) =>
          c.lock_id === current?.lock_id &&
          c.bundle_id === current.bundle_id &&
          (!current.recipe_id || c.automation?.recipe_id === current.recipe_id),
      ),
    ),
  );
  const choice = choices[selected];
  const [mode, setMode] = useState(current?.mode ?? "live");
  const [automate, setAutomate] = useState(
    !!current?.recipe_id && current.recipe_id === choice.automation?.recipe_id,
  );
  const [profile, setProfile] = useState(
    profiles.find((p) => p === current?.training_cpu_profile) ?? profiles[0],
  );
  const initialFingerprint = useMemo(
    () =>
      JSON.stringify({
        choices,
        profiles,
        automation_missing,
      }),
    [choices, profiles, automation_missing],
  );
  const currentFingerprint = useMemo(
    () =>
      JSON.stringify({
        choices: data.choices,
        profiles: data.profiles,
        automation_missing: data.automation_missing,
      }),
    [data.choices, data.profiles, data.automation_missing],
  );
  const ready = !!choice.automation && !automation_missing.length;
  const stale =
    data.version !== version ||
    data.champion_id !== champion_id ||
    currentFingerprint !== initialFingerprint;
  const locked = pending || stale || conflict;

  function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || disabled || !champion_id) return;
    const fields = new FormData(event.currentTarget);
    submit({
      expected_version: version,
      champion_id,
      mode,
      bundle_id: choice.bundle_id,
      lock_id: choice.lock_id,
      episode: String(fields.get("episode")).trim(),
      deadline: String(fields.get("deadline")).trim(),
      seed: Number(fields.get("seed")),
      window_seconds: Number(fields.get("window_seconds")),
      grace_seconds: Number(fields.get("grace_seconds")),
      verify: Number(fields.get("verify")),
      train: Number(fields.get("train")),
      gate: Number(fields.get("gate")),
      ...(ready &&
        automate && { ...choice.automation, training_cpu_profile: profile }),
    });
  }

  return (
    <form onSubmit={activate} className="flex flex-col gap-page">
      {stale && !pending && !conflict && (
        <Callout variant="warning" title={t("configuration.conflict")} />
      )}
      <fieldset disabled={locked} className="flex flex-col min-w-0 gap-page">
        <Card as="section" padding="md" className="flex flex-col gap-section">
          <Title title={t("configuration.resources")} />
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Select
              size="lg"
              label={t("configuration.selection")}
              value={String(selected)}
              onChange={(value) => {
                setSelected(Number(value));
                setAutomate(false);
              }}
              options={choices.map((c, i) => ({
                value: String(i),
                label: c.model,
                hint: [
                  c.bundle_id.slice(0, 8),
                  c.lock_id.slice(0, 8),
                  c.automation?.recipe_id.slice(0, 8),
                ]
                  .filter(Boolean)
                  .join(" · "),
              }))}
            />
            <Select
              size="lg"
              label={t("configuration.automation")}
              value={ready && automate ? "b4" : "observe"}
              onChange={(value) => setAutomate(value === "b4")}
              options={[
                { value: "observe", label: t("configuration.observe") },
                { value: "b4", label: t("configuration.b4"), disabled: !ready },
              ]}
            />
            {ready && automate && (
              <Select
                size="lg"
                label={t("configuration.cpu")}
                value={profile}
                onChange={setProfile}
                options={profiles.map((value) => ({ value, label: value }))}
              />
            )}
          </div>
          {!ready && (
            <Callout
              variant="info"
              title={t("configuration.observeOnly")}
              description={(automation_missing.length
                ? automation_missing
                : (["pair"] as const)
              )
                .map((k) => t(`configuration.missing.${k}`))
                .join(" ")}
            />
          )}
          <ResourceFields
            choice={choice}
            pair={choice.automation}
            cpu={ready && automate ? profile : null}
          />
          <CollapsibleSection title={t("configuration.pilot")}>
            <PilotFields choice={choice} />
          </CollapsibleSection>
        </Card>
        <Card as="section" padding="md" className="flex flex-col gap-page">
          <Title title={t("configuration.settings")} />
          {current && (
            <p className="text-style-body text-color-muted-foreground">
              {t("configuration.history")}
            </p>
          )}
          <div className="flex flex-col gap-group">
            <p className="text-style-overline uppercase text-color-muted-foreground">
              {t("ui.sectionEpisodeSchedule")}
            </p>
            <div className="grid gap-4 md:grid-cols-3">
              <Input
                name="episode"
                required
                maxLength={160}
                pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]*"
                controlSize="lg"
                label={t("overview.episode")}
                helperText={t("ui.episodePatternHint")}
                defaultValue={current?.episode}
              />
              <Select
                size="lg"
                label={t("overview.mode")}
                value={mode}
                onChange={(value) =>
                  setMode(value === "live" ? "live" : "replay")
                }
                options={["live", "replay"].map((value) => ({
                  value,
                  label: t(`overview.${value}`),
                }))}
              />
              <Input
                name="deadline"
                required
                controlSize="lg"
                label={t("configuration.deadline")}
                placeholder={t("configuration.example")}
                helperText={t("configuration.example")}
                defaultValue={current?.deadline}
              />
            </div>
          </div>
          <Divider />
          <div className="flex flex-col gap-group">
            <p className="text-style-overline uppercase text-color-muted-foreground">
              {t("ui.sectionWindowTiming")}
            </p>
            <div className="grid gap-4 md:grid-cols-3">
              <Input
                name="seed"
                required
                type="number"
                controlSize="lg"
                label={t("configuration.seed")}
                min={0}
                max={Number.MAX_SAFE_INTEGER}
                defaultValue={current?.seed ?? 1701}
              />
              <Input
                name="window_seconds"
                required
                type="number"
                controlSize="lg"
                label={t("configuration.window_seconds")}
                min={60}
                max={86400}
                defaultValue={current?.window_seconds ?? 900}
              />
              <Input
                name="grace_seconds"
                required
                type="number"
                controlSize="lg"
                label={t("configuration.grace_seconds")}
                min={0}
                max={3600}
                defaultValue={current?.grace_seconds ?? 120}
              />
            </div>
          </div>
          <Divider />
          <div className="flex flex-col gap-group">
            <p className="text-style-overline uppercase text-color-muted-foreground">
              {t("ui.sectionLabelQuotas")}
            </p>
            <div className="grid gap-4 md:grid-cols-3">
              {pools.map((name) => (
                <Input
                  key={name}
                  type="number"
                  name={name}
                  required
                  controlSize="lg"
                  min={0}
                  max={2147483647}
                  label={t("configuration.quota", {
                    purpose: t(`purpose.${name}`),
                  })}
                  defaultValue={current?.quota[name]}
                />
              ))}
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="submit" loading={pending} disabled={disabled}>
              {t("configuration.activate")}
            </Button>
          </div>
        </Card>
      </fieldset>
    </form>
  );
}
