import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";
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
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { toast } from "@/shared/lib/toastStore";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { CtContent, CtMetadata, CtStatusBadge } from "./CtContent";

export function LabelingInbox({ projectId }: { projectId: string }) {
  const { t, date, number } = useCtFormatters();
  const { t: common } = useTranslation("common");
  const client = useQueryClient();
  const [status, setStatus] = useState("all");
  const [purpose, setPurpose] = useState("all");
  const [page, setPage] = useState(1);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [submitting, setSubmitting] = useState<{
    itemId: string;
    label: BinaryLabel;
  } | null>(null);
  const [uploadResult, setUploadResult] =
    useState<FeedbackUploadResponse | null>(null);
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
    setSubmitting({ itemId: item.item_id, label });
    try {
      await ctApi.feedback(
        projectId,
        item.request_id,
        item.item_id,
        label,
        crypto.randomUUID(),
      );
      toast.success(t("labels.feedbackSaved"));
      await refresh();
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setSubmitting(null);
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

  function closeUpload() {
    if (uploading) return;
    setUploadOpen(false);
    setFile(null);
    setUploadError("");
  }

  const columns: ColumnDef<InboxItem>[] = [
    {
      id: "prediction_id",
      header: t("inbox.columns.predictionId"),
      cell: ({ row: { original } }) => (
        <ResourceId value={original.prediction_id} />
      ),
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
        <CtStatusBadge status={original.status} />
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
            ? (original.class_mapping[original.true_label] ??
              original.true_label)
            : "—";
          return (
            <span className="text-style-body-strong text-color-foreground">
              {name}
            </span>
          );
        }
        if (original.status !== "reserved") return "—";
        const rowBusy = submitting?.itemId === original.item_id;
        return (
          <div className="flex flex-wrap gap-1">
            {(["0", "1"] as const).map((key) => {
              const display = original.class_mapping[key] ?? key;
              return (
                <Button
                  key={key}
                  size="sm"
                  variant="secondary"
                  loading={rowBusy && submitting?.label === key}
                  disabled={rowBusy}
                  aria-label={t("ui.labelItemAction", {
                    label: display,
                    prediction: original.prediction_id,
                  })}
                  onClick={() => void labelOne(original, key)}
                >
                  {display}
                </Button>
              );
            })}
          </div>
        );
      },
    },
  ];

  const isFiltered = status !== "all" || purpose !== "all";

  return (
    <div className="flex flex-col min-w-0 gap-section">
      <Card padding="md" className="flex flex-col min-w-0 gap-section">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap gap-3">
            <Select
              wrapperClassName="w-full sm:w-48"
              size="md"
              label={t("labels.filter")}
              value={status}
              onChange={(value) => {
                setStatus(value);
                setPage(1);
              }}
              options={[
                { value: "all", label: t("labels.all") },
                { value: "reserved", label: t("inbox.statuses.reserved") },
                { value: "revealed", label: t("inbox.statuses.revealed") },
                { value: "expired", label: t("inbox.statuses.expired") },
              ]}
            />
            <Select
              wrapperClassName="w-full sm:w-48"
              size="md"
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
              loading={exporting}
              disabled={exporting}
              onClick={() => void exportCsv()}
            >
              {t("inbox.exportCsv")}
            </Button>
            <Button
              onClick={() => {
                setFile(null);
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
              [
                t("inbox.statuses.revealed"),
                number(query.data.counts.revealed),
              ],
              [t("inbox.statuses.expired"), number(query.data.counts.expired)],
            ]}
          />
        )}
      </Card>

      <CtContent query={query} onMissingPage={page > 1 ? () => setPage(1) : undefined}>
        {(data) =>
          data.results.length ? (
            <Table<InboxItem>
              data={data.results}
              columns={columns}
              getRowId={(row) => row.item_id}
              emptyMessage={t("inbox.empty")}
              page={page}
              pageSize={
                data.count > data.page_size ? data.page_size : undefined
              }
              totalCount={data.count}
              onPageChange={setPage}
            />
          ) : (
            <Placeholder
              title={t("inbox.empty")}
              action={
                isFiltered ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setStatus("all");
                      setPurpose("all");
                      setPage(1);
                    }}
                  >
                    {t("ui.resetFilters")}
                  </Button>
                ) : undefined
              }
            />
          )
        }
      </CtContent>

      {uploadOpen && (
        <BaseDialog
          onClose={closeUpload}
          disabled={uploading}
          title={t("inbox.uploadCsv")}
          footer={
            <>
              <Button
                variant="secondary"
                disabled={uploading}
                onClick={closeUpload}
              >
                {common("actions.close")}
              </Button>
              <Button
                loading={uploading}
                disabled={!file || uploading}
                onClick={() => void uploadCsv()}
              >
                {t("inbox.submitCsv")}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-section">
            <p className="text-style-body text-color-muted-foreground">
              {t("inbox.uploadHint")}
            </p>
            <FileDropzone
              accept=".csv,text/csv"
              required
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
              <div className="flex flex-col gap-group">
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
                  <ul className="flex flex-col max-h-48 list-disc gap-tight overflow-auto rounded-surface border border-danger-border bg-danger-subtle py-2.5 pr-3 pl-7 text-style-caption text-color-danger">
                    {uploadResult.errors.map((err) => (
                      <li key={`${err.row}-${err.prediction_id}-${err.message}`}>
                        {t("self.row", { value: number(err.row) })} ·{" "}
                        {err.prediction_id || "—"} · {err.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </BaseDialog>
      )}
    </div>
  );
}
