import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, RefreshCw, Trash2 } from "lucide-react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { getApiErrorMessage } from "@/shared/api/errors";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import { ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import type { DatasetView } from "@/features/ct/workspaceTypes";

export function DatasetSnapshotCard({
  projectId,
  snapshot,
  isPreviewActive = false,
  onPreview,
  children,
}: {
  projectId: string;
  snapshot: DatasetView;
  isPreviewActive?: boolean;
  onPreview?: () => void;
  children?: ReactNode;
}) {
  const { t, number } = useCtFormatters();
  const client = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const rowErrors = useQuery({
    queryKey: ctQueryKeys.datasetErrors(projectId, snapshot.id),
    queryFn: ({ signal }) =>
      ctWorkspaceApi.rowErrors(projectId, snapshot.id, signal),
    enabled: showErrors,
  });

  async function retry() {
    setRetrying(true);
    setError("");
    try {
      await ctWorkspaceApi.retryDataset(projectId, snapshot.id, snapshot.version);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      await client.invalidateQueries({
        queryKey: ctQueryKeys.datasets(projectId),
      });
      setRetrying(false);
    }
  }

  async function remove() {
    setDeleting(true);
    setError("");
    try {
      await ctWorkspaceApi.deleteDataset(projectId, snapshot.id);
      setConfirmOpen(false);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      await client.invalidateQueries({
        queryKey: ctQueryKeys.datasets(projectId),
      });
      setDeleting(false);
    }
  }

  const active =
    snapshot.state === "deleting" ||
    (snapshot.state === "validating" && !snapshot.expires_at);
  const cannotDelete =
    active || snapshot.read_only || snapshot.referenced_by > 0;

  return (
    <li className="flex flex-col gap-group p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col min-w-0 gap-tight">
          <div className="flex flex-wrap items-center gap-2">
            <EditableResourceName
              name={
                snapshot.display_name ||
                snapshot.title ||
                defaultDisplayName("dataset", snapshot.id)
              }
              isDefaultName={
                snapshot.is_default_name ?? !snapshot.display_name
              }
              editable={!snapshot.read_only && snapshot.state !== "deleting"}
              textClassName="wrap-anywhere text-style-section-title text-color-foreground"
              onSave={async (nextName) => {
                await ctWorkspaceApi.renameDataset(
                  projectId,
                  snapshot.id,
                  nextName,
                );
                await Promise.all([
                  client.invalidateQueries({
                    queryKey: ctQueryKeys.datasets(projectId),
                  }),
                  client.invalidateQueries({
                    queryKey: ctQueryKeys.datasetDetail(projectId, snapshot.id),
                  }),
                ]);
                toast.success(t("fields.datasetNameUpdated"));
              }}
            />
            <ResourceId value={snapshot.id} maxLength={8} />
            <Badge
              variant={
                snapshot.state === "ready"
                  ? "success"
                  : snapshot.state === "failed"
                    ? "danger"
                    : "info"
              }
            >
              {t(
                snapshot.state === "validating" && snapshot.expires_at
                  ? "self.awaitingMapping"
                  : "self." + snapshot.state,
              )}
            </Badge>
          </div>
          <p className="wrap-anywhere text-style-body text-color-muted-foreground">
            {snapshot.file_name}
            {snapshot.rows != null
              ? ` · ${t("self.rows", { value: number(snapshot.rows) })} · ${t("self.positive", { value: number(snapshot.positive_rows) })}`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {snapshot.state === "failed" && (
            <>
              <Button
                size="md"
                variant="secondary"
                loading={retrying}
                disabled={retrying}
                onClick={() => void retry()}
              >
                {t("self.retryValidation")}
              </Button>
              <Button
                size="md"
                variant="secondary"
                aria-expanded={showErrors}
                onClick={() => setShowErrors(!showErrors)}
              >
                {t("self.rowErrors")}
              </Button>
            </>
          )}
          {snapshot.state === "ready" && onPreview && (
            <Button
              size="md"
              variant={"info-outline"}
              aria-pressed={isPreviewActive}
              icon={
                isPreviewActive ? (
                  <RefreshCw className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )
              }
              onClick={onPreview}
            >
              {t(isPreviewActive ? "ui.retryPreview" : "self.preview")}
            </Button>
          )}
          <Button
            size="md"
            variant="danger-outline"
            icon={<Trash2 className="h-4 w-4" />}
            disabled={cannotDelete}
            onClick={() => setConfirmOpen(true)}
          >
            {t("self.delete")}
          </Button>
        </div>
      </div>
      {error && <Callout role="alert" variant="danger" title={error} />}
      {snapshot.referenced_by > 0 && (
        <Callout
          variant="info"
          title={t("self.referenced", { value: number(snapshot.referenced_by) })}
          description={t("self.referencedDescription")}
        />
      )}
      {snapshot.error_summary.map((issue) => (
        <p key={issue.code} className="text-style-body text-color-danger">
          {number(issue.count)} ·{" "}
          {t("self.hints." + issue.code, { defaultValue: issue.hint })}
        </p>
      ))}
      {showErrors && (
        <div
          className="max-h-60 overflow-auto rounded-surface border border-danger-border bg-danger-subtle p-3 text-style-caption text-color-danger"
          aria-live="polite"
        >
          {rowErrors.isPending && t("self.loading")}
          {rowErrors.isError && (
            <Button size="sm" onClick={() => void rowErrors.refetch()}>
              {t("self.retry")}
            </Button>
          )}
          {rowErrors.data && (
            <ul className="flex flex-col list-disc gap-tight pl-4">
              {rowErrors.data.map((issue, index) => (
                <li key={`${issue.row}-${issue.column}-${index}`}>
                  {t("self.row", { value: number(issue.row) })} · {issue.column}{" "}
                  · {issue.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {children}
      <ConfirmDialog
        open={confirmOpen}
        title={t("ui.confirmDeleteSnapshotTitle")}
        description={t("ui.confirmDeleteSnapshotDescription")}
        confirmText={t("self.delete")}
        tone="danger"
        loading={deleting}
        onCancel={() => {
          if (!deleting) setConfirmOpen(false);
        }}
        onConfirm={() => {
          if (!deleting) void remove();
        }}
      />
    </li>
  );
}
