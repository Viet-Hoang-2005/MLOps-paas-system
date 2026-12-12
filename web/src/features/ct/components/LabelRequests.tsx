import type { ColumnDef } from "@tanstack/react-table";
import { useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLabelActions } from "@/features/ct/hooks/useLabelActions";
import {
  useLabelRequest,
  useLabelRequests,
} from "@/features/ct/hooks/useCtQueries";
import { labelRequestStatuses } from "@/features/ct/status";
import type {
  BinaryLabel,
  LabelItem,
  LabelRequestDetail,
  LabelRequestRow,
  LabelRequestStatus,
} from "@/features/ct/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import BaseDialog from "@/shared/components/BaseDialog";
import { Button } from "@/shared/components/Button";
import { Callout } from "@/shared/components/Callout";
import { Card, CardContent } from "@/shared/components/Card";
import { ConfirmDialog } from "@/shared/components/ConfirmDialog";
import { PageBody } from "@/shared/components/PageBody";
import { Select } from "@/shared/components/Select";
import { Table } from "@/shared/components/Table";
import { formatDateTime, formatNumber } from "@/shared/i18n/formatters";
import { toast } from "@/shared/lib/toastStore";
import {
  CtContent,
  CtDetailLink,
  CtId,
  CtList,
  CtMetadata,
  CtStatusBadge,
  type CtListRoute,
} from "./CtContent";
import { EvaluatorTokenDialog } from "./EvaluatorTokenDialog";

type Filter = LabelRequestStatus | "all";

export function LabelRequests({
  projectId,
  status,
  setStatus,
  ...route
}: CtListRoute & {
  projectId: string;
  status: Filter;
  setStatus: (status: Filter) => void;
}) {
  const { t, i18n } = useTranslation("ct");
  const query = useLabelRequests(projectId, route.page, status);
  const columns: ColumnDef<LabelRequestRow>[] = [
    {
      id: "id",
      header: t("labels.request"),
      cell: ({ row: { original } }) => (
        <CtDetailLink to={route.detailLink(original.id)}>
          <CtId value={original.id} />
        </CtDetailLink>
      ),
    },
    {
      id: "purpose",
      header: t("labels.purpose"),
      cell: ({ row }) => t(`purpose.${row.original.purpose}`),
    },
    {
      id: "status",
      header: t("fields.status"),
      cell: ({ row }) => <CtStatusBadge status={row.original.status} />,
    },
    {
      id: "count",
      header: t("labels.requested"),
      cell: ({ row }) =>
        formatNumber(row.original.requested_count, i18n.language),
    },
    {
      id: "expires",
      header: t("labels.expires"),
      cell: ({ row }) =>
        row.original.expires_at
          ? formatDateTime(row.original.expires_at, i18n.language)
          : "—",
    },
  ];

  return (
    <>
      <Select
        wrapperClassName="max-w-56"
        label={t("labels.filter")}
        value={status}
        onChange={(value) => setStatus(value as Filter)}
        options={[
          ...labelRequestStatuses.map((value) => ({
            value,
            label: t(`status.${value}`),
          })),
          { value: "all", label: t("labels.all") },
        ]}
      />
      <CtList
        {...route}
        query={query}
        columns={columns}
        emptyTitle={t(
          status === "all" ? "labels.emptyTitle" : "labels.noMatches",
        )}
        emptyDescription={t(
          status === "all"
            ? "labels.emptyDescription"
            : "labels.filteredDescription",
        )}
        emptyAction={
          status !== "all" && (
            <Button variant="secondary" onClick={() => setStatus("all")}>
              {t("labels.showAll")}
            </Button>
          )
        }
      />
    </>
  );
}

export function LabelRequestDetails({
  projectId,
  id,
}: {
  projectId: string;
  id: string;
}) {
  const query = useLabelRequest(projectId, id);
  return (
    <CtContent query={query}>
      {(request) => (
        <RequestItems
          projectId={projectId}
          request={request}
          updatedAt={query.dataUpdatedAt}
        />
      )}
    </CtContent>
  );
}

function RequestItems({
  projectId,
  request,
  updatedAt,
}: {
  projectId: string;
  request: LabelRequestDetail;
  updatedAt: number;
}) {
  const { t, i18n } = useTranslation("ct");
  const { t: common } = useTranslation("common");
  const { feedback, cancel } = useLabelActions(projectId, request.id);
  const [selectedItemId, setSelectedItemId] = useState<string>();
  const [label, setLabel] = useState<BinaryLabel | "">("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [page, setPage] = useState(1);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pageSize = 20;
  const selected = request.items.find((item) => item.id === selectedItemId);
  const active =
    request.status === "pending" &&
    request.expires_at !== null &&
    Date.parse(request.expires_at) > updatedAt;
  const busy = feedback.isPending || cancel.isPending;

  function rememberTrigger(event: MouseEvent<HTMLButtonElement>) {
    trigger.current = event.currentTarget;
  }

  function restoreFocus(event?: Event) {
    event?.preventDefault();
    if (trigger.current?.isConnected && !trigger.current.disabled)
      trigger.current.focus();
    else heading.current?.focus();
  }

  function closeLabel() {
    setSelectedItemId(undefined);
    setLabel("");
    feedback.reset();
  }

  const columns: ColumnDef<LabelItem>[] = [
    {
      id: "sample",
      header: t("labels.sample"),
      cell: ({ row }) => <CtId value={row.original.sample_key} />,
    },
    {
      id: "prediction",
      header: t("labels.prediction"),
      cell: ({ row }) => <CtId value={row.original.prediction_id} />,
    },
    {
      id: "status",
      header: t("fields.status"),
      cell: ({ row }) => <CtStatusBadge status={row.original.status} />,
    },
    {
      id: "actions",
      header: t("fields.actions"),
      cell: ({ row: { original } }) =>
        original.status === "reserved" ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={!active || busy}
            aria-label={t("labels.labelSample", {
              sample: original.sample_key || original.prediction_id,
            })}
            onClick={(event) => {
              rememberTrigger(event);
              setSelectedItemId(original.id);
            }}
          >
            {t("labels.addLabel")}
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <PageBody
        title={
          <h2 ref={heading} tabIndex={-1} className="text-style-heading">
            {t("labels.request")}
          </h2>
        }
      >
        <div className="space-y-4 p-5">
          <CtMetadata
            fields={[
              [t("fields.id"), <CtId value={request.id} />],
              [t("fields.status"), <CtStatusBadge status={request.status} />],
              [t("labels.purpose"), t(`purpose.${request.purpose}`)],
              [t("labels.round"), formatNumber(request.round, i18n.language)],
              [
                t("labels.expires"),
                request.expires_at
                  ? formatDateTime(request.expires_at, i18n.language)
                  : "—",
              ],
              [
                t("labels.window"),
                <CtDetailLink
                  to={`?id=${encodeURIComponent(request.window_id)}`}
                >
                  <CtId value={request.window_id} />
                </CtDetailLink>,
              ],
            ]}
          />
          {request.status === "pending" && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={!active || busy}
                onClick={(event) => {
                  rememberTrigger(event);
                  setShowToken(true);
                }}
              >
                {t("labels.issueToken")}
              </Button>
              <Button
                variant="danger"
                disabled={!active || busy}
                onClick={(event) => {
                  rememberTrigger(event);
                  setConfirmCancel(true);
                }}
              >
                {t("labels.cancel")}
              </Button>
            </div>
          )}
        </div>
      </PageBody>
      <Card>
        <CardContent className="space-y-3">
          <h2 className="text-style-heading">{t("labels.items")}</h2>
          <Table
            data={request.items.slice((page - 1) * pageSize, page * pageSize)}
            getRowId={(item) => item.id}
            columns={columns}
            emptyMessage={t("labels.noItems")}
            page={page}
            pageSize={request.items.length > pageSize ? pageSize : undefined}
            totalCount={request.items.length}
            onPageChange={setPage}
          />
        </CardContent>
      </Card>
      {selected && (
        <BaseDialog
          title={t("labels.addLabel")}
          description={t("labels.assignTo", {
            sample: selected.sample_key || selected.prediction_id,
          })}
          onClose={closeLabel}
          onCloseAutoFocus={restoreFocus}
          disabled={feedback.isPending}
        >
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!label || !active || busy || selected.status !== "reserved")
                return;
              feedback.mutate(
                { itemId: selected.id, label },
                {
                  onSuccess: () => {
                    closeLabel();
                    toast.success(t("labels.feedbackSaved"));
                  },
                },
              );
            }}
          >
            {feedback.error && (
              <Callout
                variant="danger"
                description={getApiErrorMessage(
                  feedback.error,
                  t("labels.feedbackFailed"),
                )}
              />
            )}
            <Select
              label={t("labels.label")}
              placeholder={t("labels.pickLabel")}
              value={label}
              onChange={(value) => setLabel(value as BinaryLabel)}
              disabled={!active || busy || selected.status !== "reserved"}
              options={[
                { value: "0", label: t("labels.zero") },
                { value: "1", label: t("labels.one") },
              ]}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={closeLabel} disabled={busy}>
                {common("actions.close")}
              </Button>
              <Button
                type="submit"
                loading={feedback.isPending}
                disabled={!label || !active || selected.status !== "reserved"}
              >
                {t("labels.submit")}
              </Button>
            </div>
          </form>
        </BaseDialog>
      )}
      <ConfirmDialog
        open={confirmCancel && active}
        title={t("labels.cancel")}
        description={t("labels.cancelDescription")}
        confirmText={t("labels.cancel")}
        tone="danger"
        loading={cancel.isPending}
        onCancel={() => {
          if (cancel.isPending) return;
          setConfirmCancel(false);
          trigger.current?.focus();
        }}
        onConfirm={() => {
          if (cancel.isPending) return;
          cancel.mutate(undefined, {
            onSuccess: (result) => {
              setConfirmCancel(false);
              if (result.status === "cancelled")
                toast.success(t("labels.cancelled"));
              else toast.warning(t(`status.${result.status}`));
              heading.current?.focus();
            },
            onError: (error) =>
              toast.error(getApiErrorMessage(error, t("labels.cancelFailed"))),
          });
        }}
      />
      {showToken && (
        <EvaluatorTokenDialog
          projectId={projectId}
          id={request.id}
          canIssue={active}
          onClose={() => setShowToken(false)}
          onCloseAutoFocus={restoreFocus}
        />
      )}
    </>
  );
}
