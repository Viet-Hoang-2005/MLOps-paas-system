import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { automationApi } from "@/features/ct/api/automationApi";
import { replayApi } from "@/features/ct/api/replayApi";
import { CtContent } from "@/features/ct/components/CtContent";
import { ReplayReport } from "@/features/ct/components/replay/ReplayReport";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { getApiErrorMessage } from "@/shared/api/errors";
import { useDocumentTitle } from "@/shared/hooks/useDocumentTitle";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { Callout } from "@/shared/components/feedback/Callout";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";

export default function CtReplayReportPage() {
  const { modelId, sessionId } = useParams();
  if (!modelId) return <Navigate to={routes.ct} replace />;
  if (!sessionId) return <Navigate to={`${routes.projectCt(modelId)}?tab=replay`} replace />;
  return (
    <CtReplayReportContent
      key={`${modelId}:${sessionId}`}
      projectId={modelId}
      sessionId={sessionId}
    />
  );
}

function CtReplayReportContent({
  projectId,
  sessionId,
}: {
  projectId: string;
  sessionId: string;
}) {
  const { t } = useCtFormatters();
  const { selectedModel } = useModelSelection();
  const client = useQueryClient();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const replayUrl = `${routes.projectCt(projectId)}?${new URLSearchParams({
    tab: "replay",
    session: sessionId,
  })}`;

  const query = useQuery({
    queryKey: ctQueryKeys.replayReport(projectId, sessionId),
    queryFn: ({ signal }) => automationApi.report(sessionId, signal),
    retry: false,
  });

  useDocumentTitle(
    query.data
      ? [
          query.data.details.session_display_name ||
            defaultDisplayName("replay", sessionId),
          selectedModel?.name,
        ]
      : null,
  );

  async function download(format: "json" | "csv") {
    setExporting(true);
    setError("");
    try {
      const blob = await automationApi.download(sessionId, format);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `replay-${sessionId}.${format}`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("p4.report.exportFailed")));
    } finally {
      setExporting(false);
    }
  }

  return (
    <PageStack fillHeight className="w-full tabular-nums">
      <PageHeader
        title={t("p4.report.title")}
        description={t("p4.report.description")}
        breadcrumbs={[
          { label: t("title"), to: routes.projectCt(projectId) },
          { label: t("tabs.replay"), to: replayUrl },
          {
            label:
              query.data?.details.session_display_name ||
              defaultDisplayName("replay", sessionId),
          },
        ]}
        actions={
          query.data ? (
            <EditableResourceName
              name={
                query.data.details.session_display_name ||
                defaultDisplayName("replay", sessionId)
              }
              isDefaultName={
                query.data.details.session_is_default_name ??
                !query.data.details.session_display_name
              }
              onSave={async (nextName) => {
                await replayApi.renameSession(sessionId, nextName);
                await Promise.all([
                  client.invalidateQueries({
                    queryKey: ctQueryKeys.replayReport(projectId, sessionId),
                  }),
                  client.invalidateQueries({
                    queryKey: ctQueryKeys.replaySessions(projectId),
                  }),
                ]);
                toast.success(t("fields.sessionNameUpdated"));
              }}
            />
          ) : undefined
        }
        backLink={{ to: replayUrl, label: t("p4.report.back") }}
      />
      {error && <Callout role="alert" variant="danger" title={error} />}
      <CtContent query={query}>
        {(payload) => (
          <ReplayReport
            payload={payload}
            exporting={exporting}
            exportReport={(format) => void download(format)}
          />
        )}
      </CtContent>
    </PageStack>
  );
}
