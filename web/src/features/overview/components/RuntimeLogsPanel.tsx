import { TerminalViewer } from "@/shared/components/viewers/TerminalViewer";
import { useRuntimeLogStream } from "@/shared/hooks/useRuntimeLogStream";
import { useTranslation } from "react-i18next";

export function RuntimeLogsPanel({
  deploymentId,
}: {
  deploymentId: string;
}) {
  const { t } = useTranslation("overview");
  const stream = useRuntimeLogStream({
    source: deploymentId ? { kind: "deployment", id: deploymentId } : null,
    enabled: Boolean(deploymentId),
    terminalStatuses: ["failed", "stopped", "unconfirmed"],
  });

  return (
    <TerminalViewer
      title={t("workflow.runtimeLogs")}
      bodyClassName="h-[28rem] min-h-72"
      logs={
        stream.error
          ? [...stream.logs, `${t("workflow.runtimeLogsUnavailable")}: ${stream.error}`]
          : stream.logs
      }
      placeholder={t("workflow.noRuntimeLogs")}
    />
  );
}
