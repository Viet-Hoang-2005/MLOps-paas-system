import { Pause, Play } from "lucide-react";
import { useState } from "react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import type {
  ConfigRevision,
  LiveCtStatus,
} from "@/features/ct/workspaceTypes";

export function LiveCtBanner({
  live,
  selected,
  revisions,
  onSelectRevision,
  canActivateLive,
  canAutoCutover,
  busy,
  onActivate,
  onDeactivate,
}: {
  live: LiveCtStatus;
  selected?: ConfigRevision;
  revisions?: ConfigRevision[];
  onSelectRevision?: (revisionId: string) => void;
  canActivateLive: boolean;
  canAutoCutover: boolean;
  busy: boolean;
  onActivate: (revisionId: string) => Promise<void>;
  onDeactivate: () => Promise<void>;
}) {
  const { t, number } = useCtFormatters();
  const [confirmAction, setConfirmAction] = useState<
    "activate" | "deactivate" | null
  >(null);

  const canActivate =
    canActivateLive &&
    (selected?.document.cutover.mode !== "automatic" || canAutoCutover) &&
    selected?.state === "published" &&
    selected.document.mode === "live" &&
    selected.baseline === "ready" &&
    (!live.active || live.revision_id !== selected.id);

  return (
    <>
      <Card padding="md" className="flex flex-col min-w-0 gap-group">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-style-section-title text-color-foreground">
              {t("liveCt.title")}
            </h3>
            <Badge variant={live.active ? "success" : "neutral"}>
              {t(live.active ? "liveCt.active" : "liveCt.inactive")}
            </Badge>
            {live.active && live.revision_display_name && (
              <Badge variant="info">{live.revision_display_name}</Badge>
            )}
            {live.active && live.episode_key && (
              <ResourceId
                value={live.episode_key}
                display={live.episode_key.replace(
                  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
                  (uuid) => uuid.slice(0, 8),
                )}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canActivateLive && revisions && revisions.length > 0 && onSelectRevision && (
              <Select
                aria-label={t("overview.policy")}
                size="md"
                className="w-56"
                value={selected?.id ?? ""}
                disabled={live.active || busy}
                onChange={onSelectRevision}
                options={revisions.map((rev) => ({
                  value: rev.id,
                  label: `#${rev.revision} · ${rev.display_name || defaultDisplayName("config", rev.id)}`,
                }))}
              />
            )}
            {canActivate && (
              <Button
                size="md"
                icon={<Play className="h-4 w-4" />}
                disabled={busy}
                onClick={() => setConfirmAction("activate")}
              >
                {t("liveCt.activate")}
              </Button>
            )}
            {live.active && (
              <Button
                size="md"
                variant="danger"
                icon={<Pause className="h-4 w-4" />}
                disabled={busy}
                onClick={() => setConfirmAction("deactivate")}
              >
                {t("liveCt.deactivate")}
              </Button>
            )}
          </div>
        </div>
        {!live.active && !canActivate && (
          <p className="text-style-body text-color-muted-foreground">
            {t("ui.liveEligibilityHint")}
          </p>
        )}
        {live.baseline_stale && (
          <Callout variant="warning" title={t("liveCt.baselineStale")} />
        )}
        {!live.active && live.deactivated_reason === "champion_changed" && (
          <Callout variant="warning" title={t("liveCt.championChanged")} />
        )}
      </Card>

      {confirmAction && (confirmAction === "deactivate" || selected) && (
        <ConfirmDialog
          open
          title={t(
            confirmAction === "activate"
              ? "liveCt.activate"
              : "liveCt.deactivate",
          )}
          confirmText={t(
            confirmAction === "activate"
              ? "liveCt.activate"
              : "liveCt.deactivate",
          )}
          description={t(
            confirmAction === "activate"
              ? live.public_endpoint &&
                selected?.document.cutover.mode === "automatic"
                ? "liveCt.confirmPublicAutomatic"
                : "liveCt.confirmActivate"
              : "liveCt.confirmDeactivate",
            { revision: number(selected?.revision ?? 0) },
          )}
          tone={confirmAction === "deactivate" ? "danger" : "default"}
          loading={busy}
          onCancel={() => {
            if (!busy) setConfirmAction(null);
          }}
          onConfirm={() => {
            if (busy) return;
            void (async () => {
              if (confirmAction === "activate" && selected) {
                await onActivate(selected.id);
              } else if (confirmAction === "deactivate") {
                await onDeactivate();
              }
              setConfirmAction(null);
            })();
          }}
        />
      )}
    </>
  );
}
