import { deploymentStatuses } from "@/features/deployments/buildHistoryStatus";
import type {
  BuildRegistrationStatus,
  BuildStatus,
  DeploymentStatus,
} from "@/shared/types/model";
import {
  StepLine,
  type StepLineState,
  type StepLineStep,
} from "@/shared/components/feedback/StepLine";
import { Card } from "@/shared/components/ui/Card";
import { GitBranch, Package, Rocket } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

export interface DeploymentStepLineProps {
  currentStage: "build" | "deploy";
  buildStatus?: BuildStatus;
  imageMissing?: boolean;
  registrationStatus?: BuildRegistrationStatus;
  deploymentStatus?: DeploymentStatus;
  deploymentError?: string | null;
}

export function DeploymentStepLine({
  currentStage,
  buildStatus,
  imageMissing = false,
  registrationStatus,
  deploymentStatus,
  deploymentError,
}: DeploymentStepLineProps) {
  const { t } = useTranslation("deployments");

  const steps = useMemo<StepLineStep[]>(() => {
    const buildState: StepLineState =
      buildStatus === "ready" && !imageMissing
        ? "completed"
        : buildStatus === "failed"
          ? "failed"
          : buildStatus === "cancelled" || imageMissing
            ? "cancelled"
            : buildStatus && ["pending", "queued", "building"].includes(buildStatus)
              ? "active"
              : currentStage === "build"
                ? "active"
                : "pending";

    const registerState: StepLineState =
      registrationStatus === "registered"
        ? "completed"
        : registrationStatus === "failed"
          ? "failed"
          : registrationStatus === "registering"
            ? "active"
            : "pending";

    const deployState: StepLineState =
      deploymentStatus === "succeeded"
        ? "completed"
        : deploymentStatus === "failed"
          ? "failed"
          : deploymentStatus === "unconfirmed"
            ? "cancelled"
            : deploymentStatus &&
                ["pending", "deploying"].includes(deploymentStatus)
              ? "active"
              : currentStage === "deploy" && registrationStatus === "registered"
                ? "active"
                : "pending";

    const buildHelper = imageMissing
      ? t("workflow.buildImageMissing")
      : buildStatus
        ? t(`workflow.${buildStatus}`, { defaultValue: buildStatus })
        : undefined;

    const registerHelper = registrationStatus
      ? t(`workflow.${registrationStatus}`, {
          defaultValue: registrationStatus,
        })
      : undefined;

    const deployStatusKey = deploymentStatus
      ? deploymentStatuses[deploymentStatus].label
      : undefined;
    const deployHelper =
      deploymentError ||
      (deployStatusKey
        ? t(deployStatusKey)
        : t(deploymentStatuses.not_deployed.label));

    return [
      {
        id: "build",
        label: t("workflow.build"),
        state: buildState,
        color: buildState === "completed" ? "success" : "primary",
        icon: Package,
        helper: buildHelper,
      },
      {
        id: "register",
        label: t("workflow.register"),
        state: registerState,
        color: registerState === "completed" ? "success" : "primary",
        icon: GitBranch,
        helper: registerHelper,
      },
      {
        id: "deploy",
        label: t("workflow.deploymentModel"),
        state: deployState,
        color: deployState === "completed" ? "success" : "primary",
        icon: Rocket,
        helper: deployHelper,
      },
    ];
  }, [
    buildStatus,
    currentStage,
    deploymentError,
    deploymentStatus,
    imageMissing,
    registrationStatus,
    t,
  ]);

  return (
    <Card as="section" padding="lg" className="overflow-x-auto">
      <StepLine steps={steps} />
    </Card>
  );
}
