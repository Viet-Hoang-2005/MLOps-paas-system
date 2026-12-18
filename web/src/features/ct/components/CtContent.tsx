import type { ReactNode, Ref } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { CtDisabledError, isCtNotFound } from "@/features/ct/api/ctApi";
import { ctStatusTone, type CtStatus } from "@/features/ct/status";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { Callout } from "@/shared/components/feedback/Callout";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Table } from "@/shared/components/data-display/Table";
import type { Paginated } from "@/shared/types";

export interface CtListRoute {
  episode?: string;
  page: number;
  setPage: (page: number) => void;
  detailLink: (id: string) => string;
}

interface CtQuery<T> {
  data: T | undefined;
  error: unknown;
  isFetching: boolean;
  refetch: () => Promise<unknown>;
}

export function CtContent<T>({
  query,
  onMissingPage,
  children,
}: {
  query: CtQuery<T>;
  onMissingPage?: () => void;
  children: (data: T) => ReactNode;
}) {
  const { t } = useTranslation("ct");
  const { t: common } = useTranslation("common");
  const { data, error } = query;
  const retry = () => void query.refetch();

  if (error instanceof CtDisabledError) {
    return (
      <Placeholder
        title={t("disabled.title")}
        description={t("disabled.description")}
      />
    );
  }
  if (isCtNotFound(error)) {
    return (
      <Placeholder
        title={t("missing.title")}
        description={t("missing.description")}
        action={
          onMissingPage && (
            <Button variant="secondary" onClick={onMissingPage}>
              {t("missing.firstPage")}
            </Button>
          )
        }
      />
    );
  }
  if (data === undefined) {
    return error ? (
      <Placeholder
        variant="error"
        title={t("error.title")}
        description={getApiErrorMessage(error, t("error.description"))}
        onRetry={retry}
      />
    ) : (
      <Loading className="min-h-64" />
    );
  }
  return (
    <>
      {error && (
        <Callout
          variant="warning"
          title={t("error.refresh")}
          description={getApiErrorMessage(error, t("error.description"))}
          action={
            <Button
              size="sm"
              variant="secondary"
              loading={query.isFetching}
              onClick={retry}
            >
              {common("actions.retry")}
            </Button>
          }
        />
      )}
      {children(data)}
    </>
  );
}

export function CtList<T extends { id: string }>({
  query,
  columns,
  page,
  setPage,
  emptyTitle,
  emptyDescription,
  emptyAction,
}: Omit<CtListRoute, "detailLink"> & {
  query: CtQuery<Paginated<T>>;
  columns: ColumnDef<T>[];
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: ReactNode;
}) {
  return (
    <CtContent
      query={query}
      onMissingPage={page > 1 ? () => setPage(1) : undefined}
    >
      {(data) =>
        data.results.length ? (
          <Table
            data={data.results}
            getRowId={(row) => row.id}
            columns={columns}
            page={page}
            pageSize={
              page === 1 && data.count === data.results.length ? undefined : 30
            }
            totalCount={data.count}
            onPageChange={setPage}
          />
        ) : (
          <Placeholder
            title={emptyTitle}
            description={emptyDescription}
            action={emptyAction}
          />
        )
      }
    </CtContent>
  );
}

export function CtStatusBadge({ status }: { status: CtStatus }) {
  const { t } = useTranslation("ct");
  return (
    <Badge
      className="whitespace-nowrap"
      variant={ctStatusTone[status] ?? "neutral"}
    >
      {t(`status.${status}`, { defaultValue: t("status.unknown") })}
    </Badge>
  );
}

export function CtHeading({
  title,
  status,
  ref,
}: {
  title: string;
  status?: CtStatus;
  ref?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2
        ref={ref}
        tabIndex={ref ? -1 : undefined}
        className="text-style-heading text-color-foreground"
      >
        {title}
      </h2>
      {status && <CtStatusBadge status={status} />}
    </div>
  );
}

export function WindowLink({ id }: { id: string }) {
  const [params] = useSearchParams();
  const episode = params.get("episode_key");
  const next = new URLSearchParams({ id });
  if (episode) next.set("episode_key", episode);
  return <CtId value={id} to={`?${next}`} />;
}

export function CtId({
  value,
  to,
  copyable = false,
}: {
  value: string | null;
  to?: string;
  copyable?: boolean;
}) {
  if (!value) return "—";
  const code = (
    <code className="font-mono wrap-anywhere text-style-code-sm text-color-foreground">
      {value}
    </code>
  );
  const content = to ? <CtDetailLink to={to}>{code}</CtDetailLink> : code;
  if (!copyable) return content;
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {content}
      <CopyButton value={value} className="h-6 w-6 shrink-0" />
    </span>
  );
}

export function CtDetailLink({
  to,
  children,
  id,
}: {
  to: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <Link
      className="inline-block rounded-compact text-color-primary underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      to={to}
    >
      {children}
      {id && (
        <code className="block min-w-36 font-mono wrap-anywhere text-style-code-sm text-color-muted-foreground">
          {id}
        </code>
      )}
    </Link>
  );
}

export function CtMetadata({
  fields,
}: {
  fields: [label: string, value: ReactNode][];
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
      {fields.map(([label, value]) => (
        <InfoItem
          key={label}
          label={label}
          value={value}
          valueClassName="text-style-body-strong wrap-anywhere"
        />
      ))}
    </div>
  );
}
