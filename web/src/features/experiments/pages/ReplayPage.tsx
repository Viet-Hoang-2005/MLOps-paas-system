import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import {
  ReplayDetails,
  ReplayError,
  ReplayStatus,
} from "@/features/experiments/components/ReplayDetails";
import {
  useRenameReplay,
  useReplay,
  useReplayCommand,
} from "@/features/experiments/hooks/useReplays";
import { replayActions } from "@/features/experiments/types";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { formatDateTime } from "@/shared/i18n/formatters";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";

export default function ReplayPage() {
  const { replayId = "" } = useParams();
  const { t } = useTranslation("experiments");
  return (
    <PageStack className="min-w-0">
      <PageHeader
        title={t("replay.title")}
        description={t("replay.description")}
        breadcrumbs={[
          {
            label: t("common:navigation.experiments"),
            to: routes.experiments,
          },
          { label: replayId ? replayId.slice(0, 8) : t("replay.title") },
        ]}
        backLink={{
          to: routes.experiments,
          label: t("common:navigation.experiments"),
        }}
      />
      <ReplayConsole key={replayId} id={replayId} />
    </PageStack>
  );
}

function ReplayConsole({ id }: { id: string }) {
  const { t, i18n } = useTranslation("experiments");
  const query = useReplay(id);
  const command = useReplayCommand();
  const renameReplay = useRenameReplay();
  const [confirmStop, setConfirmStop] = useState(false);

  if (query.isPending) return <Loading className="min-h-64" />;
  if (query.isError)
    return <ReplayError error={query.error} retry={query.refetch} />;
  const session = query.data;
  const actions = replayActions.filter((action) =>
    session.allowed_actions.includes(action),
  );
  const stopping = session.state === "stopping";
  const paused = session.state === "paused" || session.state === "pausing";
  return (
    <>
      <Card padding="md" className="flex flex-col gap-section">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 wrap-anywhere flex flex-col gap-tight">
            <div className="flex flex-wrap items-center gap-2">
              <EditableResourceName
                name={
                  session.display_name ||
                  defaultDisplayName("replay", session.id)
                }
                isDefaultName={
                  session.is_default_name ?? !session.display_name
                }
                textClassName="text-style-section-title text-color-foreground"
                isPending={renameReplay.isPending}
                onSave={async (nextName) => {
                  await renameReplay.mutateAsync({
                    id: session.id,
                    displayName: nextName,
                  });
                  toast.success(t("ui.sessionNameUpdated"));
                }}
              />
              <ResourceId value={session.id} maxLength={8} />
            </div>
            <p className="flex flex-wrap items-center gap-1.5 text-style-body text-color-muted-foreground">
              <span>{session.project_name}</span>
              <span aria-hidden="true">·</span>
              <span>{t("replay." + session.mode)}</span>
            </p>
          </div>
          <div role="status">
            <ReplayStatus session={session} />
          </div>
        </div>
        <Loading
          variant="progress"
          size="sm"
          text={t("replay.windows")}
          value={session.cursor}
          max={session.total_windows}
          indicatorClassName="motion-reduce:transition-none"
        />
        {session.error && (
          <Callout variant="danger" description={session.error} />
        )}
        {(stopping || session.wait_reason) && (
          <Callout
            role="status"
            variant={stopping ? "warning" : "info"}
            title={t(stopping ? "replay.stopping" : "replay.waiting")}
            description={session.wait_reason}
          />
        )}
        {session.deadline_at && (
          <p className="text-style-body-strong text-color-foreground">
            {t("replay.deadline")}{" "}
            <time dateTime={session.deadline_at}>
              {formatDateTime(session.deadline_at, i18n.language, {
                dateStyle: "medium",
                timeStyle: "long",
                timeZone: "UTC",
              })}
            </time>
          </p>
        )}
        {command.error && <ReplayError error={command.error} />}
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-3">
            {actions.map((action) => (
              <Button
                key={action}
                size="md"
                variant={
                  action === "stop"
                    ? "danger-outline"
                    : action === "advance" && actions.includes("resume")
                      ? "secondary"
                      : "primary"
                }
                disabled={command.isPending}
                loading={
                  command.isPending &&
                  "action" in command.variables &&
                  command.variables.action === action
                }
                onClick={(event) => {
                  if (event.detail > 1) return;
                  if (action === "stop") {
                    setConfirmStop(true);
                    return;
                  }
                  command.mutate({ session, action });
                }}
              >
                {t(`replay.action.${action}`)}
              </Button>
            ))}
          </div>
        )}
        {(paused || actions.includes("pause") || actions.includes("stop")) && (
          <p className="text-style-body text-color-muted-foreground">
            {(paused || actions.includes("pause")) && t("replay.pauseHint")}{" "}
            {actions.includes("stop") && t("replay.stopHint")}
          </p>
        )}
      </Card>
      <Card padding="md" className="flex flex-col gap-section">
        <ReplayDetails source={session} />
      </Card>
      <ConfirmDialog
        open={confirmStop}
        title={t("ui.confirmStopTitle")}
        description={t("ui.confirmStopDescription")}
        confirmText={t("replay.action.stop")}
        tone="danger"
        loading={command.isPending}
        onCancel={() => {
          if (!command.isPending) setConfirmStop(false);
        }}
        onConfirm={() => {
          if (command.isPending) return;
          command.mutate(
            { session, action: "stop" },
            { onSettled: () => setConfirmStop(false) },
          );
        }}
      />
    </>
  );
}
