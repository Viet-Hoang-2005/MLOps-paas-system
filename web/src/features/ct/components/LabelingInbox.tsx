import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { ctApi } from "@/features/ct/api/ctApi";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import type {
  BinaryLabel,
  FeedbackUploadResponse,
  InboxItem,
} from "@/features/ct/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Table } from "@/shared/components/data-display/Table";
import { Pagination } from "@/shared/components/data-display/Pagination";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { toast } from "@/shared/lib/toastStore";
import { CtId, CtMetadata } from "./CtContent";

export function LabelingInbox({ projectId }: { projectId: string }) {
  const { t, date, number } = useCtFormatters();
  const client = useQueryClient();
  const [status, setStatus] = useState("reserved");
  const [purpose, setPurpose] = useState("all");
  const [page, setPage] = useState(1);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [submittingItem, setSubmittingItem] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<FeedbackUploadResponse | null>(
    null,
  );
  const [uploadError, setUploadError] = useState("");

  const query = useQuery({
    queryKey: ctQueryKeys.labelingInbox(projectId, status, purpose, page),
    queryFn: ({ signal }) =>
      ctApi.inbox(projectId, status, purpose, page, signal),
    enabled: !!projectId,
  });

  async function refresh() {
    await client.invalidateQueries({
      queryKey: ctQueryKeys.project(projectId),
    });
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const blob = await ctApi.exportInboxCsv(projectId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `labeling-inbox-${projectId}.csv`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, t("inbox.exportFailed")));
    } finally {
      setExporting(false);
    }
  }

  async function labelOne(item: InboxItem, label: BinaryLabel) {
    setSubmittingItem(item.item_id);
    try {
      await ctApi.feedback(
        projectId,
        item.request_id,
        item.item_id,
        label,
        crypto.randomUUID(),
      );
      toast.success(t("labels.saved"));
      await refresh();
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setSubmittingItem(null);
    }
  }

  async function uploadCsv() {
    if (!file || uploading) return;
    setUploading(true);
    setUploadError("");
    try {
      const summary = await ctApi.uploadFeedbackCsv(
        projectId,
        file,
        crypto.randomUUID(),
      );
      setUploadResult(summary);
      setFile(null);
      await refresh();
    } catch (failure) {
      setUploadError(getApiErrorMessage(failure, t("inbox.uploadFailed")));
    } finally {
      setUploading(false);
    }
  }

  const columns: ColumnDef<InboxItem>[] = [
    {
      id: "prediction_id",
      header: t("inbox.columns.predictionId"),
      cell: ({ row: { original } }) => <CtId value={original.prediction_id} />,
    },
    {
      id: "purpose",
      header: t("inbox.columns.purpose"),
      cell: ({ row: { original } }) => t(`purpose.${original.purpose}`),
    },
    {
      id: "status",
      header: t("fields.status"),
      cell: ({ row: { original } }) => (
        <Badge
          variant={
            original.status === "revealed"
              ? "success"
              : original.status === "expired"
                ? "danger"
                : "info"
          }
        >
          {t(`inbox.statuses.${original.status}`)}
        </Badge>
      ),
    },
    {
      id: "predicted_at",
      header: t("inbox.columns.predictedAt"),
      cell: ({ row: { original } }) => date(original.predicted_at),
    },
    {
      id: "expires_at",
      header: t("labels.expires"),
      cell: ({ row: { original } }) => date(original.expires_at),
    },
    {
      id: "label",
      header: t("inbox.columns.label"),
      cell: ({ row: { original } }) => {
        if (original.status === "revealed") {
          const name = original.true_label
            ? original.class_mapping[original.true_label] ?? original.true_label
            : "—";
          return <span className="font-medium">{name}</span>;
        }
        if (original.status !== "reserved") return "—";
        const busy = submittingItem === original.item_id;
        return (
          <div className="flex flex-wrap gap-1">
            {(["0", "1"] as const).map((key) => (
              <Button
                key={key}
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => void labelOne(original, key)}
              >
                {original.class_mapping[key] ?? key}
              </Button>
            ))}
          </div>
        );
      },
    },
  ];

  const totalPages = query.data
    ? Math.max(1, Math.ceil(query.data.count / query.data.page_size))
    : 1;

  return (
    <div className="min-w-0 space-y-4">
      <Card padding="md" className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap gap-3">
            <Select
              wrapperClassName="min-w-44"
              label={t("labels.filter")}
              value={status}
              onChange={(value) => {
                setStatus(value);
                setPage(1);
              }}
              options={[
                { value: "reserved", label: t("inbox.statuses.reserved") },
                { value: "revealed", label: t("inbox.statuses.revealed") },
                { value: "expired", label: t("inbox.statuses.expired") },
                { value: "all", label: t("labels.all") },
              ]}
            />
            <Select
              wrapperClassName="min-w-44"
              label={t("inbox.columns.purpose")}
              value={purpose}
              onChange={(value) => {
                setPurpose(value);
                setPage(1);
              }}
              options={[
                { value: "all", label: t("labels.all") },
                { value: "verify", label: t("purpose.verify") },
                { value: "train", label: t("purpose.train") },
                { value: "gate", label: t("purpose.gate") },
              ]}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={exporting}
              onClick={() => void exportCsv()}
            >
              {t("inbox.exportCsv")}
            </Button>
            <Button
              onClick={() => {
                setUploadResult(null);
                setUploadError("");
                setUploadOpen(true);
              }}
            >
              {t("inbox.uploadCsv")}
            </Button>
          </div>
        </div>
        {query.data && (
          <CtMetadata
            fields={[
              [t("inbox.statuses.reserved"), number(query.data.counts.pending)],
              [t("inbox.statuses.revealed"), number(query.data.counts.revealed)],
              [t("inbox.statuses.expired"), number(query.data.counts.expired)],
            ]}
          />
        )}
      </Card>

      {query.isPending && <Loading />}
      {query.isError && (
        <Placeholder
          variant="error"
          title={t("self.error")}
          onRetry={() => void query.refetch()}
        />
      )}
      {query.data && (
        <>
          <Table<InboxItem>
            data={query.data.results}
            columns={columns}
            getRowId={(row) => row.item_id}
            emptyMessage={t("inbox.empty")}
          />
          {totalPages > 1 && (
            <Pagination
              page={page}
              totalPages={totalPages}
              onPageChange={setPage}
            />
          )}
        </>
      )}

      {uploadOpen && (
        <BaseDialog
          onClose={() => setUploadOpen(false)}
          title={t("inbox.uploadCsv")}
        >
          <div className="space-y-4">
            <p className="text-style-body text-color-muted-foreground">
              {t("inbox.uploadHint")}
            </p>
            <FileDropzone
              accept=".csv,text/csv"
              title={file?.name ?? t("inbox.uploadCsv")}
              subtitle={t("self.chooseFile")}
              hint={t("inbox.csvColumnsHint")}
              removeTitle={t("self.removeFile")}
              disabled={uploading}
              hasFile={!!file}
              onChange={setFile}
            />
            {uploadError && (
              <Callout role="alert" variant="danger" title={uploadError} />
            )}
            {uploadResult && (
              <div className="space-y-3">
                <Callout
                  variant={uploadResult.accepted > 0 ? "success" : "warning"}
                  title={t("inbox.uploadSummary", {
                    accepted: number(uploadResult.accepted),
                    total: number(uploadResult.total_rows),
                  })}
                  description={t("inbox.uploadBreakdown", {
                    duplicate: number(uploadResult.duplicate),
                    late: number(uploadResult.late),
                    notFound: number(uploadResult.not_found),
                    invalid: number(uploadResult.invalid),
                  })}
                />
                {uploadResult.errors.length > 0 && (
                  <div className="max-h-48 overflow-auto rounded-surface border border-border p-3 text-style-caption text-color-danger">
                    {uploadResult.errors.map((err, idx) => (
                      <p key={idx}>
                        {t("self.row", { value: number(err.row) })} ·{" "}
                        {err.prediction_id || "—"} · {err.message}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                disabled={uploading}
                onClick={() => setUploadOpen(false)}
              >
                {t("common:actions.close")}
              </Button>
              <Button
                loading={uploading}
                disabled={!file || uploading}
                onClick={() => void uploadCsv()}
              >
                {t("inbox.submitCsv")}
              </Button>
            </div>
          </div>
        </BaseDialog>
      )}
    </div>
  );
}
