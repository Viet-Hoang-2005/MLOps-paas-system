import {
  CheckCircle2,
  Database,
  Play,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { CtContent } from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import {
  ProgressLine,
  type ProgressLineStep,
} from "@/shared/components/feedback/ProgressLine";
import { Card } from "@/shared/components/ui/Card";
import { Setup } from "./Setup";
import { Datasets } from "./Datasets";
import { Revisions } from "./Revisions";
import { Replay } from "./Replay";
import { Automation } from "./Automation";
import { useDatasetSnapshots, useRevisions } from "./useSelfService";
import type { ConfigurationAccess } from "./api";

export default function Workspace({
  projectId,
  access,
  tab,
  candidateEnabled,
}: {
  projectId: string;
  access: ConfigurationAccess;
  tab: "setup" | "datasets" | "revisions" | "replay" | "automation";
  candidateEnabled: boolean;
}) {
  const { t } = useCtFormatters();
  const datasets = useDatasetSnapshots(
    projectId,
    access.datasets || access.replay,
  );
  const revisions = useRevisions(
    projectId,
    tab !== "setup" && tab !== "datasets" && access.revisions,
  );

  const hasReadyDataset = Boolean(
    datasets.data?.some((item) => item.state === "ready"),
  );
  const hasPublishedPolicy = Boolean(
    revisions.data?.some(
      (item) => item.state === "published" && item.baseline === "ready",
    ),
  );
  const hasAutomation = Boolean(
    revisions.data?.some((item) => Boolean(item.document.bindings.recipe_id)),
  );

  const workflowSteps: ProgressLineStep[] = [
    {
      id: "setup",
      label: t("ui.workflowSteps.setup"),
      icon: CheckCircle2,
      state:
        tab === "setup"
          ? "active"
          : hasReadyDataset || hasPublishedPolicy
            ? "completed"
            : "pending",
    },
    {
      id: "datasets",
      label: t("ui.workflowSteps.datasets"),
      icon: Database,
      state:
        tab === "datasets"
          ? "active"
          : hasReadyDataset
            ? "completed"
            : "pending",
    },
    {
      id: "revisions",
      label: t("ui.workflowSteps.policy"),
      icon: SlidersHorizontal,
      state:
        tab === "revisions"
          ? "active"
          : hasPublishedPolicy
            ? "completed"
            : "pending",
    },
    {
      id: "replay",
      label: t("ui.workflowSteps.replay"),
      icon: Play,
      state: tab === "replay" ? "active" : "pending",
    },
    ...(candidateEnabled
      ? [
          {
            id: "automation",
            label: t("ui.workflowSteps.automation"),
            icon: Sparkles,
            state:
              tab === "automation"
                ? ("active" as const)
                : hasAutomation
                  ? ("completed" as const)
                  : ("pending" as const),
          },
        ]
      : []),
  ];

  const showGuide = tab !== "replay";

  if (tab === "setup") {
    return (
      <section className="min-w-0 space-y-4">
        <Card padding="sm" className="overflow-x-auto">
          <ProgressLine steps={workflowSteps} className="@container min-w-0" />
        </Card>
        <Setup projectId={projectId} />
      </section>
    );
  }
  return (
    <section className="min-w-0 space-y-4">
      {showGuide && (
        <Card padding="sm" className="overflow-x-auto">
          <ProgressLine steps={workflowSteps} className="@container min-w-0" />
        </Card>
      )}
      {tab === "datasets" ? (
        <CtContent query={datasets}>
          {(data) => <Datasets projectId={projectId} snapshots={data} />}
        </CtContent>
      ) : tab === "replay" || tab === "automation" ? (
        <CtContent query={datasets}>
          {(snapshots) => (
            <CtContent query={revisions}>
              {(rows) =>
                tab === "automation" ? (
                  <Automation
                    projectId={projectId}
                    snapshots={snapshots}
                    revisions={rows}
                  />
                ) : (
                  <Replay
                    projectId={projectId}
                    snapshots={snapshots}
                    revisions={rows}
                    candidateEnabled={candidateEnabled}
                  />
                )
              }
            </CtContent>
          )}
        </CtContent>
      ) : (
        <CtContent query={revisions}>
          {(rows) => (
            <Revisions
              projectId={projectId}
              snapshots={datasets.data ?? []}
              snapshotsLoading={datasets.isPending}
              revisions={rows}
              canComputeBaseline={access.baseline}
            />
          )}
        </CtContent>
      )}
    </section>
  );
}
