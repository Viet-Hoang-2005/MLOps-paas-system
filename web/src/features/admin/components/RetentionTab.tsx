import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { adminApi } from "@/features/admin/api/adminApi";
import { adminQueryKeys } from "@/features/admin/queryKeys";
import type { RetentionCleanupResult } from "@/features/admin/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { formatDateTime } from "@/shared/i18n/formatters";

export function RetentionTab() {
  const { t, i18n } = useTranslation("admin");
  const client = useQueryClient();
  const query = useQuery({
    queryKey: adminQueryKeys.retention(),
    queryFn: ({ signal }) => adminApi.retention(signal),
  });

  const [draft, setDraft] = useState<{
    replayDays?: string;
    matrixDays?: string;
    uploadHours?: string;
    auditDays?: string;
  }>({});
  const [busy, setBusy] = useState(false);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [result, setResult] = useState<RetentionCleanupResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const replayDays =
    draft.replayDays ?? String(query.data?.replay_session_retention_days ?? 90);
  const matrixDays =
    draft.matrixDays ?? String(query.data?.matrix_retention_days ?? 90);
  const uploadHours =
    draft.uploadHours ??
    String(query.data?.abandoned_upload_retention_hours ?? 24);
  const auditDays =
    draft.auditDays ?? String(query.data?.audit_log_retention_days ?? 365);

  async function save() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await adminApi.updateRetention({
        replay_session_retention_days: Math.max(1, Number(replayDays) || 90),
        matrix_retention_days: Math.max(1, Number(matrixDays) || 90),
        abandoned_upload_retention_hours: Math.max(
          1,
          Number(uploadHours) || 24,
        ),
        audit_log_retention_days: Math.max(7, Number(auditDays) || 365),
      });
      setDraft({});
      setNotice(t("retention.saved"));
      await client.invalidateQueries({ queryKey: adminQueryKeys.retention() });
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("error")));
    } finally {
      setBusy(false);
    }
  }

  async function runCleanup(dryRun: boolean) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await adminApi.runRetentionCleanup(dryRun);
      setResult(res);
      if (!dryRun) {
        await client.invalidateQueries({
          queryKey: adminQueryKeys.retention(),
        });
      }
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("error")));
    } finally {
      setBusy(false);
      setConfirmCleanup(false);
    }
  }

  if (query.isPending) return <Loading className="min-h-40" />;

  return (
    <div className="flex flex-col gap-section">
      <div>
        <h3 className="text-style-section-title">{t("retention.title")}</h3>
      </div>

      {error && <Callout variant="danger" title={error} />}
      {notice && <Callout variant="success" title={notice} />}

      <Card className="flex flex-col gap-section p-section">
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            type="number"
            min={1}
            max={3650}
            label={t("retention.replayDays")}
            value={replayDays}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, replayDays: e.target.value }))
            }
          />
          <Input
            type="number"
            min={1}
            max={3650}
            label={t("retention.matrixDays")}
            value={matrixDays}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, matrixDays: e.target.value }))
            }
          />
          <Input
            type="number"
            min={1}
            max={720}
            label={t("retention.uploadHours")}
            value={uploadHours}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, uploadHours: e.target.value }))
            }
          />
          <Input
            type="number"
            min={7}
            max={3650}
            label={t("retention.auditDays")}
            value={auditDays}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, auditDays: e.target.value }))
            }
          />
        </div>
        <Callout
          variant="info"
          title={t("retention.lastCleanup")}
          description={
            query.data?.last_cleanup_at
              ? formatDateTime(query.data.last_cleanup_at, i18n.language)
              : t("retention.never")
          }
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Button
            variant="secondary"
            fullWidth
            disabled={busy}
            onClick={() => void runCleanup(true)}
          >
            {t("retention.dryRun")}
          </Button>
          <Button
            variant="primary"
            fullWidth
            disabled={busy}
            onClick={() => void save()}
          >
            {t("retention.save")}
          </Button>
          <Button
            variant="danger"
            fullWidth
            disabled={busy}
            onClick={() => setConfirmCleanup(true)}
          >
            {t("retention.execute")}
          </Button>
        </div>
      </Card>

      {result && (
        <Callout
          variant={result.dry_run ? "info" : "success"}
          title={
            result.dry_run
              ? t("retention.dryRunResult")
              : t("retention.cleanupResult")
          }
          description={
            <ul className="list-disc pl-4">
              <li>
                {t("retention.countReplaySessions")}:{" "}
                {result.counts.replay_sessions}
              </li>
              <li>
                {t("retention.countMatrices")}: {result.counts.replay_matrices}
              </li>
              <li>
                {t("retention.countUploads")}: {result.counts.abandoned_uploads}
              </li>
              <li>
                {t("retention.countAuditLogs")}: {result.counts.audit_logs}
              </li>
            </ul>
          }
        />
      )}

      <ConfirmDialog
        open={confirmCleanup}
        title={t("retention.confirmTitle")}
        description={t("retention.confirmDescription")}
        confirmText={t("retention.execute")}
        tone="danger"
        loading={busy}
        onConfirm={() => void runCleanup(false)}
        onCancel={() => setConfirmCleanup(false)}
      />
    </div>
  );
}
