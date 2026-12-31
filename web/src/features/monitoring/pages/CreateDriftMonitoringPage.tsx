import { routes } from "@/app/router/paths";
import { monitorReferenceDownloadPath } from "@/features/monitoring/api/driftApi";
import { useDriftMonitorForm } from "@/features/monitoring/hooks/useDriftMonitorForm";
import { productionPreview } from "@/features/monitoring/productionPreview";
import { versionReferenceDownloadPath } from "@/features/versions/api/versionApi";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card } from "@/shared/components/ui/Card";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { DataViewer } from "@/shared/components/viewers/DataViewer";
import { Divider } from "@/shared/components/ui/Divider";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { Input } from "@/shared/components/ui/Input";
import { Loading } from "@/shared/components/feedback/Loading";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Select } from "@/shared/components/ui/Select";
import { Slider } from "@/shared/components/ui/Slider";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { useOriginalDownload } from "@/shared/hooks/useOriginalDownload";
import { formatNumber } from "@/shared/i18n/formatters";
import {
  DISPLAY_NAME_MAX_LENGTH,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import { Database, Download } from "lucide-react";
import Papa from "papaparse";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  useBlocker,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";

function CsvPreview({
  title,
  badge,
  actions,
  text,
  loading,
  loadingText,
  error,
  empty,
  onRetry,
}: {
  title?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  text?: string;
  loading: boolean;
  loadingText?: string;
  error: unknown;
  empty: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation("monitoring");

  if (!loading && error) {
    return (
      <Placeholder
        variant="error"
        className="h-125 justify-center"
        description={getApiErrorMessage(
          error,
          t("createPage.previewLoadFailed"),
        )}
        onRetry={onRetry}
      />
    );
  }

  if (!loading && !text) {
    return (
      <Placeholder
        className="h-125 justify-center"
        icon={<Database className="h-8 w-8" />}
        description={empty}
      />
    );
  }

  return (
    <div className="h-125 w-full overflow-hidden">
      <DataViewer
        key={loading ? "loading" : text}
        title={title}
        badge={badge}
        actions={actions}
        initialCsvText={text ?? ""}
        loading={loading}
        loadingText={loadingText || t("statuses.loading", { ns: "common" })}
        readOnly
      />
    </div>
  );
}

export default function CreateDriftMonitoringPage() {
  const { monitorId } = useParams();
  const [params, setParams] = useSearchParams();
  const projectId = params.get("projectId") || "";
  return (
    <CreateDriftMonitorContent
      key={`${monitorId ?? "new"}:${projectId}`}
      monitorId={monitorId}
      requestedProjectId={projectId}
      onSelectProject={(value) => setParams({ projectId: value })}
    />
  );
}

function CreateDriftMonitorContent({
  monitorId,
  requestedProjectId,
  onSelectProject,
}: {
  monitorId?: string;
  requestedProjectId: string;
  onSelectProject: (id: string) => void;
}) {
  const { t, i18n } = useTranslation("monitoring");
  const { t: tCommon } = useTranslation("common");
  const navigate = useNavigate();
  const saved = useRef(false);
  const form = useDriftMonitorForm(
    monitorId,
    requestedProjectId,
    (projectId, savedMonitorId) => {
      saved.current = true;
      navigate(routes.projectMonitoringDetail(projectId, savedMonitorId));
    },
  );
  const blocker = useBlocker(() => form.dirty && !saved.current);
  useEffect(() => {
    const handle = (event: BeforeUnloadEvent) => {
      if (form.dirty && !saved.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", handle);
    return () => window.removeEventListener("beforeunload", handle);
  }, [form.dirty]);
  const productionCsv = useMemo(
    () =>
      form.production.data?.length
        ? Papa.unparse(productionPreview(form.production.data))
        : "",
    [form.production.data],
  );
  const error = form.save.error || form.error;
  const referenceName = monitorId
    ? form.existing.data?.reference_name
    : form.project.data?.reference_data?.name || form.reference?.name;
  const original = useOriginalDownload(tCommon("referenceData.downloadFailed"));
  const originalPath = monitorId
    ? form.existing.data && monitorReferenceDownloadPath(monitorId)
    : form.hasReference &&
      form.versionId &&
      versionReferenceDownloadPath(form.versionId);

  const isReferenceLoading = Boolean(
    form.projectId && (form.project.isLoading || form.referenceQuery.isLoading),
  );
  const isProductionLoading = Boolean(
    form.projectId && (form.project.isLoading || form.production.isLoading),
  );

  const pageHeader = (
    <PageHeader
      title={t(monitorId ? "createPage.editTitle" : "createPage.createTitle")}
      description={t("createPage.description")}
      breadcrumbs={[
        {
          label: tCommon("navigation.driftMonitoring"),
          to: form.projectId
            ? routes.projectMonitoring(form.projectId)
            : routes.monitoring,
        },
        {
          label: t(
            monitorId ? "createPage.editTitle" : "createPage.createTitle",
          ),
        },
      ]}
      back
    />
  );
  if (form.deleting || form.existing.data === null) {
    return (
      <PageStack fillHeight>
        {pageHeader}
        {form.deleting ? (
          <Placeholder>
            <Loading
              size="md"
              text={t("statuses.deleting", { ns: "common" })}
            />
          </Placeholder>
        ) : (
          <Placeholder role="status" title={t("jobNotFound")} />
        )}
      </PageStack>
    );
  }

  return (
    <PageStack>
      {pageHeader}
      <form
        className="flex flex-col gap-page"
        onSubmit={(event) => {
          event.preventDefault();
          form.save.mutate();
        }}
      >
        <Card padding="lg" className="flex flex-col gap-page">
          <Stack as="section" gap="group">
            <Title
              title={t("createPage.detailsTitle")}
              description={t("createPage.detailsDescription")}
            />
            <Input
              label={t("createPage.monitorName")}
              size="lg"
              maxLength={DISPLAY_NAME_MAX_LENGTH}
              placeholder={t("resourceName.placeholder", { ns: "common" })}
              value={form.displayName}
              onChange={(event) => form.setDisplayName(event.target.value)}
              disabled={form.save.isPending}
            />
            <Select
              label={t("createPage.modelProjectLabel")}
              required
              value={form.projectId}
              disabled={Boolean(monitorId) || form.save.isPending}
              onChange={onSelectProject}
              placeholder={t("selectProject")}
              options={(form.projects.data?.models ?? [])
                .filter(
                  (item) =>
                    item.active_endpoint?.deployment_status === "succeeded",
                )
                .map((item) => ({
                  value: item.id,
                  label: formatResourceLabel(item.name, item.id),
                  badge: (
                    <Badge variant="success" className="shrink-0">
                      {t("createPage.runningBadge")}
                    </Badge>
                  ),
                }))}
            />
          </Stack>
          <Divider />
          <Stack as="section" gap="group">
            <Title
              title={t("createPage.referenceTitle")}
              description={t("referenceSnapshotHint")}
            />
            {form.projectId &&
            !form.project.isLoading &&
            !monitorId &&
            !form.hasReference ? (
              <FileDropzone
                accept=".csv"
                required
                title={referenceName || t("createPage.referenceData")}
                subtitle={t("createPage.referenceUploadHint")}
                disabled={
                  form.loading || !form.versionId || form.save.isPending
                }
                onChange={form.setReference}
              />
            ) : null}
            {form.fileError && (
              <Callout variant="danger" description={form.fileError} />
            )}
            <CsvPreview
              title={referenceName || "reference_data.csv"}
              badge={
                <Badge variant="info">
                  {t("createPage.referenceDataBadge")}
                </Badge>
              }
              actions={
                originalPath ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={original.loading}
                    icon={<Download className="h-4 w-4" />}
                    onClick={() => void original.download(originalPath)}
                  >
                    {tCommon("referenceData.downloadOriginal")}
                  </Button>
                ) : undefined
              }
              text={form.referenceQuery.data}
              loading={isReferenceLoading}
              loadingText={tCommon("referenceData.loadingData")}
              error={form.referenceQuery.error}
              empty={
                !form.projectId
                  ? t("createPage.selectProjectToViewReference")
                  : t("createPage.referenceRequired")
              }
              onRetry={() => void form.referenceQuery.refetch()}
            />
          </Stack>
          <Stack as="section" gap="group" className="border-t border-border pt-page">
            <Title
              title={t("createPage.thresholdTitle")}
              description={t("createPage.thresholdDescription")}
            />
            <div className="px-4 pt-4 pb-4">
              <Slider
                ariaLabel={t("trigger")}
                disabled={!form.projectId || form.save.isPending}
                options={form.allowedThresholds.map((value) => ({
                  value,
                  label: formatNumber(
                    value,
                    i18n.resolvedLanguage || i18n.language,
                  ),
                }))}
                value={form.triggerThreshold}
                onChange={form.setThreshold}
                getColor={(_index, value) =>
                  value >= 20000
                    ? "bg-danger"
                    : value >= 5000
                      ? "bg-warning"
                      : "bg-success"
                }
              />
            </div>
          </Stack>
          <Stack as="section" gap="group" className="border-t border-border pt-page">
            <Title
              title={t("createPage.previewTitle")}
              description={t("createPage.previewDescription")}
            />
            <CsvPreview
              title={
                <Badge variant="info">
                  {t("createPage.productionDataBadge")}
                </Badge>
              }
              text={productionCsv}
              loading={isProductionLoading}
              loadingText={t("createPage.loadingProduction")}
              error={form.production.error}
              empty={
                !form.projectId
                  ? t("createPage.selectProjectToViewProduction")
                  : t("createPage.productionEmpty")
              }
              onRetry={() => void form.production.refetch()}
            />
          </Stack>
          {form.versionChanged && (
            <Callout
              variant="warning"
              title={t("createPage.servingVersionChangedTitle")}
              description={t("createPage.servingVersionChangedDescription")}
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={form.acknowledgeVersionChange}
                >
                  {t("createPage.reviewUpdatedVersion")}
                </Button>
              }
            />
          )}
          {Boolean(error) && (
            <Callout
              variant="danger"
              description={getApiErrorMessage(error, t("createPage.saveFailed"))}
            />
          )}
        </Card>

        <div className="grid grid-cols-2 gap-4">
          <Button
            type="button"
            variant="secondary"
            fullWidth
            disabled={form.save.isPending}
            onClick={() =>
              navigate(
                form.projectId
                  ? `/dashboard/projects/${form.projectId}/monitoring`
                  : "/dashboard/monitoring",
              )
            }
          >
            {t("actions.cancel", { ns: "common" })}
          </Button>
          <Button
            type="submit"
            fullWidth
            loading={form.save.isPending}
            disabled={!form.canSave || form.save.isPending}
          >
            {t(monitorId ? "createPage.update" : "createPage.create")}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={blocker.state === "blocked"}
        title={t("fields.unsavedChanges", { ns: "common" })}
        description={t("leaveHint")}
        onConfirm={() => blocker.state === "blocked" && blocker.proceed()}
        onCancel={() => blocker.state === "blocked" && blocker.reset()}
      />
    </PageStack>
  );
}
