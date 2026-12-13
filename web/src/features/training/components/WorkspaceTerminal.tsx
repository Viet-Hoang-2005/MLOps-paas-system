import { useTranslation } from "react-i18next";
import { Activity, Clock, Cpu, HardDrive } from "lucide-react";
import { CardSummary } from "@/shared/components/ui/Card";
import {
  TerminalViewer,
  type TerminalViewerProps,
} from "@/shared/components/viewers/TerminalViewer";
import type { ComponentProps } from "react";

type Readout = Pick<
  ComponentProps<typeof CardSummary>,
  "value" | "helper" | "tone"
>;

interface Props {
  summaries?: [Readout, Readout, Readout, Readout];
  badge: TerminalViewerProps["badge"];
  logs: TerminalViewerProps["logs"];
  preparing: boolean;
  actions: TerminalViewerProps["actionButtons"];
}

export function WorkspaceTerminal({
  summaries,
  badge,
  logs,
  preparing,
  actions,
}: Props) {
  const { t } = useTranslation("training");
  return (
    <>
      {summaries && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <CardSummary
            {...summaries[0]}
            label={t("studio.metrics.cpuUsage")}
            icon={<Cpu className="h-4 w-4" />}
          />
          <CardSummary
            {...summaries[1]}
            label={t("studio.metrics.ramUsage")}
            icon={<HardDrive className="h-4 w-4" />}
          />
          <CardSummary
            {...summaries[2]}
            label={t("studio.metrics.gpuUsage")}
            icon={<Activity className="h-4 w-4" />}
          />
          <CardSummary
            {...summaries[3]}
            label={t("studio.metrics.runtimeProgress")}
            icon={<Clock className="h-4 w-4" />}
          />
        </div>
      )}
      <div id="training-terminal" />
      <TerminalViewer
        title={t("studio.terminal")}
        badge={badge}
        logs={logs}
        loading={preparing}
        loadingText={t("studio.preparingInputHint")}
        bodyClassName="h-96 max-h-[45vh] min-h-72"
        placeholder={t("studio.logPlaceholder")}
        actionButtons={actions}
      />
    </>
  );
}
