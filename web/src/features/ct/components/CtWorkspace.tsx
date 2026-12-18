import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  Database,
  Play,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { CtContent } from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import {
  StepLine,
  type StepLineStep,
} from "@/shared/components/feedback/StepLine";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { CtSetup } from "./CtSetup";
import { Datasets } from "@/features/ct/components/datasets/Datasets";
import { Revisions } from "@/features/ct/components/revisions/Revisions";
import { Replay } from "@/features/ct/components/replay/Replay";
import { Automation } from "@/features/ct/components/automation/Automation";
import {
  ctWorkspaceApi,
  type ConfigurationAccess,
} from "@/features/ct/api/ctWorkspaceApi";
import {
  useDatasetSnapshots,
  useRevisions,
} from "@/features/ct/hooks/useCtWorkspaceQueries";

export default function CtWorkspace({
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
  const [, setParams] = useSearchParams();
  const setupReadiness = useQuery({
    queryKey: ctQueryKeys.setup(projectId, undefined),
    queryFn: ({ signal }) =>
      ctWorkspaceApi.setup(projectId, undefined, signal),
    enabled: tab === "setup" && Boolean(projectId),
    retry: false,
  });
  const datasets = useDatasetSnapshots(
    projectId,
    access.datasets || access.replay,
  );
  const revisions = useRevisions(
    projectId,
    tab !== "setup" && tab !== "datasets" && access.revisions,
  );

  const setupReady = Boolean(setupReadiness.data?.ready);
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

  const workflowSteps: StepLineStep[] = [
    {
      id: "setup",
      label: t("ui.workflowSteps.setup"),
      icon: CheckCircle2,
      state:
        tab === "setup"
          ? "active"
          : setupReady || hasReadyDataset || hasPublishedPolicy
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
    {
      id: "replay",
      label: t("ui.workflowSteps.replay"),
      icon: Play,
      state: tab === "replay" ? "active" : "pending",
    },
  ];

  const activeStepIndex = workflowSteps.findIndex((step) => step.id === tab);

  function canNavigateToStep(step: StepLineStep, index: number): boolean {
    if (index <= activeStepIndex) return true;
    if (step.id === "datasets") return setupReady || hasReadyDataset;
    if (step.id === "revisions") return hasReadyDataset || hasPublishedPolicy;
    if (step.id === "automation") return hasReadyDataset || hasAutomation;
    if (step.id === "replay") return hasPublishedPolicy;
    return false;
  }

  const showGuide = tab !== "replay";
  const prevStep =
    activeStepIndex > 0 ? workflowSteps[activeStepIndex - 1] : undefined;
  const nextStep =
    activeStepIndex >= 0 && activeStepIndex < workflowSteps.length - 1
      ? workflowSteps[activeStepIndex + 1]
      : undefined;
  const canGoNext = Boolean(
    nextStep && canNavigateToStep(nextStep, activeStepIndex + 1),
  );

  const stepLineNode = (
    <Card padding="sm" className="overflow-x-auto">
      <StepLine
        steps={workflowSteps}
        color="primary"
        interactive
        canClickStep={(step, index) => canNavigateToStep(step, index)}
        onStepClick={(step) => setParams({ tab: step.id })}
        className="@container min-w-0"
      />
    </Card>
  );

  const stepFooterNode = (
    <div className="grid grid-cols-2 gap-4">
      <Button
        type="button"
        variant="secondary"
        fullWidth
        disabled={!prevStep}
        onClick={() => {
          if (prevStep) setParams({ tab: prevStep.id });
        }}
      >
        {t("actions.back", { ns: "common" })}
      </Button>
      <Button
        type="button"
        variant="primary"
        fullWidth
        disabled={!canGoNext}
        onClick={() => {
          if (nextStep && canGoNext) setParams({ tab: nextStep.id });
        }}
      >
        {t("actions.next", { ns: "common" })}
      </Button>
    </div>
  );

  if (tab === "setup") {
    return (
      <section className="min-w-0 space-y-4">
        {stepLineNode}
        <CtSetup projectId={projectId} />
        {stepFooterNode}
      </section>
    );
  }
  return (
    <section className="min-w-0 space-y-4">
      {showGuide && stepLineNode}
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
      {showGuide && stepFooterNode}
    </section>
  );
}
