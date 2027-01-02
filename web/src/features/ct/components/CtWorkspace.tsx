import { useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { ModelSelectionContext } from "@/features/projects/hooks/useModelSelection";
import {
  CheckCircle2,
  Database,
  SlidersHorizontal,
  Cpu,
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
import { Select } from "@/shared/components/ui/Select";
import { Title } from "@/shared/components/layout/Title";
import { formatResourceLabel } from "@/shared/lib/resourceName";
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
  useRecipes,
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
  const navigate = useNavigate();
  const [, setParams] = useSearchParams();
  const [setupVersionId, setSetupVersionId] = useState("");
  const [automationReady, setAutomationReady] = useState(false);
  const modelSelection = useContext(ModelSelectionContext);
  const canViewSetup = Boolean(access.revisions || access.datasets);
  const setupReadiness = useQuery({
    queryKey: ctQueryKeys.setup(projectId, setupVersionId || undefined),
    queryFn: ({ signal }) =>
      ctWorkspaceApi.setup(projectId, setupVersionId || undefined, signal),
    enabled: canViewSetup && Boolean(projectId),
    retry: false,
  });
  const datasets = useDatasetSnapshots(
    projectId,
    access.datasets || access.replay,
  );
  const revisions = useRevisions(projectId, access.revisions || access.replay);
  const recipes = useRecipes(projectId, candidateEnabled && access.revisions);

  const setupReady = Boolean(setupReadiness.data?.ready);
  const schemaCheck = setupReadiness.data?.checks.find(
    (check) => check.key === "input_schema",
  );
  const hasInputSchema = schemaCheck ? schemaCheck.passed : setupReady;
  const hasReadyDataset = Boolean(
    datasets.data?.some((item) => item.state === "ready"),
  );
  const hasPublishedPolicy = Boolean(
    revisions.data?.some(
      (item) => item.state === "published" && item.baseline === "ready",
    ),
  );
  const hasAutomation = Boolean(
    revisions.data?.some((item) => Boolean(item.document.bindings.recipe_id)) ||
      (recipes.data?.recipes?.length ?? 0) > 0,
  );

  const workflowSteps: StepLineStep[] = [
    ...(canViewSetup
      ? [
          {
            id: "setup",
            label: t("ui.workflowSteps.setup"),
            icon: CheckCircle2,
            state:
              tab === "setup"
                ? ("active" as const)
                : setupReady
                  ? ("completed" as const)
                  : ("pending" as const),
          },
        ]
      : []),
    ...(access.datasets
      ? [
          {
            id: "datasets",
            label: t("ui.workflowSteps.datasets"),
            icon: Database,
            state:
              tab === "datasets"
                ? ("active" as const)
                : hasReadyDataset
                  ? ("completed" as const)
                  : ("pending" as const),
          },
        ]
      : []),
    ...(candidateEnabled && access.revisions
      ? [
          {
            id: "automation",
            label: t("ui.workflowSteps.automation"),
            icon: Cpu,
            state:
              tab === "automation"
                ? ("active" as const)
                : hasAutomation
                  ? ("completed" as const)
                  : ("pending" as const),
          },
        ]
      : []),
    ...(access.revisions
      ? [
          {
            id: "revisions",
            label: t("ui.workflowSteps.policy"),
            icon: SlidersHorizontal,
            state:
              tab === "revisions"
                ? ("active" as const)
                : hasPublishedPolicy
                  ? ("completed" as const)
                  : ("pending" as const),
          },
        ]
      : []),
  ];

  const activeStepIndex = workflowSteps.findIndex((step) => step.id === tab);

  function canNavigateToStep(step: StepLineStep, index: number): boolean {
    if (index <= activeStepIndex) return true;
    if (step.id === "datasets") return hasInputSchema;
    if (step.id === "revisions")
      return (
        hasInputSchema &&
        (hasReadyDataset || hasPublishedPolicy) &&
        (hasAutomation || hasPublishedPolicy) &&
        (tab !== "automation" || automationReady)
      );
    if (step.id === "automation")
      return (
        hasInputSchema &&
        (hasReadyDataset || hasPublishedPolicy || hasAutomation)
      );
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
    nextStep &&
      canNavigateToStep(nextStep, activeStepIndex + 1) &&
      (tab !== "automation" || automationReady),
  );

  function goToStep(stepId: string) {
    setParams(new URLSearchParams({ tab: stepId }));
  }

  const stepLineNode = (
    <Card padding="sm" className="overflow-x-auto">
      <StepLine
        steps={workflowSteps}
        color="primary"
        interactive
        canClickStep={(step, index) => canNavigateToStep(step, index)}
        onStepClick={(step) => goToStep(step.id)}
        className="@container min-w-0"
      />
    </Card>
  );

  const stepFooterNode = (
    <div className="grid grid-cols-2 gap-4">
      {prevStep ? (
        <Button
          type="button"
          variant="secondary"
          fullWidth
          onClick={() => goToStep(prevStep.id)}
        >
          {t("actions.back", { ns: "common" })}
        </Button>
      ) : (
        <Button
          type="button"
          variant="secondary"
          fullWidth
          onClick={() => navigate(routes.projectCt(projectId))}
        >
          {t("actions.cancel", { ns: "common" })}
        </Button>
      )}
      {nextStep ? (
        <Button
          type="button"
          variant="primary"
          fullWidth
          disabled={!canGoNext}
          onClick={() => {
            if (canGoNext) goToStep(nextStep.id);
          }}
        >
          {t("actions.next", { ns: "common" })}
        </Button>
      ) : (
        <Button
          type="button"
          variant="primary"
          fullWidth
          disabled={!hasPublishedPolicy}
          onClick={() => navigate(routes.projectCt(projectId))}
        >
          {t("ui.finish")}
        </Button>
      )}
    </div>
  );

  if (tab === "setup") {
    const projectOptions = (modelSelection?.models ?? []).map((model) => ({
      value: model.id,
      label: formatResourceLabel(model.name, model.id),
    }));
    if (
      modelSelection &&
      projectId &&
      !projectOptions.some((option) => option.value === projectId)
    ) {
      projectOptions.unshift({
        value: projectId,
        label: projectId,
      });
    }
    return (
      <section className="flex flex-1 min-h-0 flex-col min-w-0 gap-section">
        {stepLineNode}
        {modelSelection && (
          <Card as="section" padding="md" gap="group" className="min-w-0">
            <Title
              title={t("setup.projectTitle")}
              description={t("setup.projectDescription")}
            />
            <Select
              size="lg"
              aria-label={t("setup.projectLabel")}
              required
              value={projectId}
              placeholder={t("setup.projectPlaceholder")}
              disabled={modelSelection.loading || projectOptions.length === 0}
              options={projectOptions}
              onChange={(nextProjectId) => {
                if (!nextProjectId || nextProjectId === projectId) return;
                setSetupVersionId("");
                modelSelection.selectModel(nextProjectId);
                navigate(`${routes.projectCtConfigure(nextProjectId)}?tab=setup`);
              }}
            />
          </Card>
        )}
        {projectId && (
          <CtSetup
            projectId={projectId}
            versionId={setupVersionId}
            onVersionChange={setSetupVersionId}
          />
        )}
        {stepFooterNode}
      </section>
    );
  }
  return (
    <section className="flex flex-1 min-h-0 flex-col min-w-0 gap-section">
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
                    onReadyChange={setAutomationReady}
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
              canLive={access.live_ct}
              canAutoCutover={access.automatic_cutover}
            />
          )}
        </CtContent>
      )}
      {showGuide && stepFooterNode}
    </section>
  );
}
