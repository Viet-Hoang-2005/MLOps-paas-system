import { isAxiosError } from "axios";
import { useState, type FormEvent } from "react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { useConfiguration } from "@/features/ct/hooks/useCtQueries";
import type { ConfigurationInput, CtConfiguration } from "@/features/ct/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Callout } from "@/shared/components/feedback/Callout";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import {
  CtContent,
  CtDetailLink,
  CtHeading,
  CtId,
  CtMetadata,
} from "./CtContent";

const pools = ["verify", "train", "gate"] as const;

export function Configuration({ projectId }: { projectId: string }) {
  const { t, date, number } = useCtFormatters();
  const { query, save } = useConfiguration(projectId);
  const [revision, reset] = useState(0);
  const conflict =
    isAxiosError(save.error) && save.error.response?.status === 409;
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
            <Card as="section" padding="md" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CtHeading title={t("configuration.current")} />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={reload}
                  disabled={save.isPending || query.isFetching}
                >
                  {t("configuration.reload")}
                </Button>
              </div>
              <CtMetadata
                fields={[
                  [
                    t("fields.champion"),
                    <span>
                      {data.champion_version && `${data.champion_version} · `}
                      <CtId value={champion_id} />
                    </span>,
                  ],
                  [t("overview.policy"), current ? number(data.version) : "—"],
                  [
                    t("overview.episode"),
                    current ? (
                      <CtDetailLink
                        to={`?${new URLSearchParams({ tab: "overview", episode_key: current.episode })}`}
                      >
                        {current.episode}
                      </CtDetailLink>
                    ) : (
                      "—"
                    ),
                  ],
                ]}
              />
              {current && (
                <>
                  <CtMetadata
                    fields={[
                      [t("overview.mode"), t(`overview.${current.mode}`)],
                      [t("overview.deadline"), date(current.deadline)],
                      [
                        t("configuration.automation"),
                        current.recipe_id
                          ? t("configuration.b4")
                          : t("configuration.observe"),
                      ],
                    ]}
                  />
                  <details>
                    <summary className="cursor-pointer text-style-control text-color-primary">
                      {t("configuration.savedSettings")}
                    </summary>
                    <div className="mt-4 space-y-4">
                      <CtMetadata
                        fields={[
                          [
                            t("fields.champion"),
                            <CtId value={current.champion_id} />,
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
                  </details>
                </>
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
          <CtId value={choice.calibration_version} />,
        ],
        [t("configuration.bundle"), <CtId value={choice.bundle_id} />],
        [t("configuration.lock"), <CtId value={choice.lock_id} />],
        [
          t("configuration.snapshot"),
          <CtId value={pair?.snapshot_id ?? null} />,
        ],
        [t("configuration.recipe"), <CtId value={pair?.recipe_id ?? null} />],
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
  const ready = !!choice.automation && !automation_missing.length;
  const stale =
    data.version !== version ||
    data.champion_id !== champion_id ||
    data.choices !== choices ||
    data.profiles !== profiles ||
    data.automation_missing !== automation_missing;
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
    <form onSubmit={activate} className="space-y-5">
      {stale && !pending && !conflict && (
        <Callout variant="warning" title={t("configuration.conflict")} />
      )}
      <fieldset disabled={locked} className="min-w-0 space-y-5">
        <Card as="section" padding="md" className="space-y-4">
          <CtHeading title={t("configuration.resources")} />
          <div className="grid gap-4 md:grid-cols-2">
            <Select
              label={t("configuration.selection")}
              value={String(selected)}
              onChange={(value) => {
                setSelected(Number(value));
                setAutomate(false);
              }}
              options={choices.map((c, i) => ({
                value: String(i),
                label: [
                  c.model,
                  c.bundle_id.slice(0, 10),
                  c.lock_id.slice(0, 10),
                  c.automation?.recipe_id.slice(0, 10),
                ]
                  .filter(Boolean)
                  .join(" · "),
              }))}
            />
            <Select
              label={t("configuration.automation")}
              value={ready && automate ? "b4" : "observe"}
              onChange={(value) => setAutomate(value === "b4")}
              options={[
                { value: "observe", label: t("configuration.observe") },
                { value: "b4", label: t("configuration.b4"), disabled: !ready },
              ]}
            />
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
            cpu={
              ready && automate ? (
                <Select
                  aria-label={t("configuration.cpu")}
                  value={profile}
                  onChange={setProfile}
                  options={profiles.map((value) => ({ value, label: value }))}
                />
              ) : null
            }
          />
          <details className="border-t border-border pt-4">
            <summary className="cursor-pointer text-style-control text-color-primary">
              {t("configuration.pilot")}
            </summary>
            <div className="mt-4">
              <PilotFields choice={choice} />
            </div>
          </details>
        </Card>
        <Card as="section" padding="md" className="space-y-4">
          <CtHeading title={t("configuration.settings")} />
          {current && (
            <p className="text-style-body text-color-muted-foreground">
              {t("configuration.history")}
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-3">
            <Input
              name="episode"
              required
              maxLength={160}
              pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]*"
              className="h-12"
              label={t("overview.episode")}
              defaultValue={current?.episode}
            />
            <Select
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
              className="h-12"
              label={t("configuration.deadline")}
              placeholder={t("configuration.example")}
              defaultValue={current?.deadline}
            />
            <Input
              name="seed"
              required
              type="number"
              className="h-12"
              label={t("configuration.seed")}
              min={0}
              max={Number.MAX_SAFE_INTEGER}
              defaultValue={current?.seed ?? 1701}
            />
            <Input
              name="window_seconds"
              required
              type="number"
              className="h-12"
              label={t("configuration.window_seconds")}
              min={60}
              max={86400}
              defaultValue={current?.window_seconds ?? 900}
            />
            <Input
              name="grace_seconds"
              required
              type="number"
              className="h-12"
              label={t("configuration.grace_seconds")}
              min={0}
              max={3600}
              defaultValue={current?.grace_seconds ?? 120}
            />
            {pools.map((name) => (
              <Input
                key={name}
                type="number"
                name={name}
                required
                className="h-12"
                min={0}
                max={2147483647}
                label={t("configuration.quota", {
                  purpose: t(`purpose.${name}`),
                })}
                defaultValue={current?.quota[name]}
              />
            ))}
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
