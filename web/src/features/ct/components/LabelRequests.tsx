import type { ColumnDef } from "@tanstack/react-table";
import { useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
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
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card, CardContent, CardHeader } from "@/shared/components/ui/Card";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { SegmentedControl } from "@/shared/components/ui/SegmentedControl";
import { Select } from "@/shared/components/ui/Select";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { Title } from "@/shared/components/layout/Title";
import { toast } from "@/shared/lib/toastStore";
import {
  CtContent,
  CtDetailLink,
  WindowLink,
  CtList,
  CtStatusBadge,
  type CtListRoute,
} from "./CtContent";
import { EvaluatorTokenDialog } from "./EvaluatorTokenDialog";
import { LabelingInbox } from "./LabelingInbox";

type Filter = LabelRequestStatus | "all";

export function LabelRequests({
  projectId,
  status,
  setStatus,
  view: controlledView,
  onViewChange,
  ...route
}: CtListRoute & {
  projectId: string;
  status: Filter;
  setStatus: (status: Filter) => void;
  view?: "requests" | "inbox";
  onViewChange?: (view: "requests" | "inbox") => void;
}) {
  const { t, date, number } = useCtFormatters();
  const [internalView, setInternalView] = useState<"requests" | "inbox">(
    "requests",
  );
  const view = controlledView ?? internalView;
  const setView = onViewChange ?? setInternalView;
  const query = useLabelRequests(projectId, route.page, status, route.episode);
  const columns: ColumnDef<LabelRequestRow>[] = [
    {
      id: "id",
      header: t("labels.request"),
      cell: ({ row: { original } }) => (
        <CtDetailLink to={route.detailLink(original.id)} id={original.id}>
          {t(`purpose.${original.purpose}`)}
        </CtDetailLink>
      ),
    },
    {
      id: "status",
      header: t("fields.status"),
      cell: ({ row }) => <CtStatusBadge status={row.original.status} />,
    },
    {
      id: "count",
      header: t("fields.samples"),
      cell: ({ row }) => number(row.original.requested_count),
    },
    {
      id: "expires",
      header: t("labels.expires"),
      cell: ({ row }) => date(row.original.expires_at),
    },
  ];

  return (
    <>
      {!controlledView && (
        <SegmentedControl
          value={view}
          onChange={setView}
          options={[
            { value: "requests", label: t("inbox.requestsView") },
            { value: "inbox", label: t("inbox.title") },
          ]}
        />
      )}
      {view === "inbox" ? (
        <>
          {route.episode && (
            <Callout
              role="status"
              variant="info"
              description={t("ui.inboxEpisodeNote")}
            />
          )}
          <LabelingInbox projectId={projectId} />
        </>
      ) : (
        <>
          <Select
            wrapperClassName="w-full sm:w-56"
            size="md"
            label={t("labels.filter")}
            value={status}
            onChange={(value) => setStatus(value as Filter)}
            options={[
              { value: "all", label: t("labels.all") },
              ...labelRequestStatuses.map((value) => ({
                value,
                label: t(`status.${value}`),
              })),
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
      )}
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
  const { t, date, number } = useCtFormatters();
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

  const sameKey = request.items.every(
    (item) => item.sample_key === item.prediction_id,
  );
  const columns: ColumnDef<LabelItem>[] = [
    {
      id: "sample",
      header: t(sameKey ? "labels.samplePrediction" : "labels.sample"),
      cell: ({ row }) => (
        <ResourceId value={row.original.sample_key} copyable={false} />
      ),
    },
  ];
  if (!sameKey)
    columns.push({
      id: "prediction",
      header: t("labels.prediction"),
      cell: ({ row }) => (
        <ResourceId value={row.original.prediction_id} copyable={false} />
      ),
    });
  columns.push({
    id: "status",
    header: t("fields.status"),
    cell: ({ row }) => <CtStatusBadge status={row.original.status} />,
  });
  if (
    request.status === "pending" &&
    request.items.some((item) => item.status === "reserved")
  ) {
    columns.push({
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
    });
  }

  return (
    <>
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={
              <span className="flex flex-wrap items-center gap-inline">
                <span ref={heading} tabIndex={-1} className="outline-none">
                  {t("labels.request")}
                </span>
                <CtStatusBadge status={request.status} />
              </span>
            }
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-section">
          <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
            <InfoItem
              label={t("labels.purpose")}
              value={t(`purpose.${request.purpose}`)}
            />
            <InfoItem
              label={t("labels.round")}
              value={number(request.round)}
              valueClassName="font-mono tabular-nums"
            />
            <InfoItem
              label={t("labels.expires")}
              value={date(request.expires_at)}
            />
            <InfoItem label={t("fields.id")}>
              <ResourceId value={request.id} />
            </InfoItem>
            <InfoItem label={t("labels.window")}>
              <WindowLink id={request.window_id} />
            </InfoItem>
            <InfoItem
              label={t("labels.requested")}
              value={number(request.items.length)}
              valueClassName="font-mono tabular-nums"
            />
          </div>
          {request.status === "pending" && !active && (
            <Callout
              role="status"
              variant="warning"
              description={t("ui.expiredRequestNotice")}
            />
          )}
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
                variant="danger-outline"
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
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title title={t("labels.items")} />
        </CardHeader>
        <CardContent>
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
          footer={
            <>
              <Button variant="secondary" onClick={closeLabel} disabled={busy}>
                {common("actions.close")}
              </Button>
              <Button
                type="submit"
                form="ct-add-label-form"
                loading={feedback.isPending}
                disabled={!label || !active || selected.status !== "reserved"}
              >
                {t("labels.submit")}
              </Button>
            </>
          }
        >
          <form
            id="ct-add-label-form"
            className="flex flex-col gap-section"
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
              size="lg"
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
