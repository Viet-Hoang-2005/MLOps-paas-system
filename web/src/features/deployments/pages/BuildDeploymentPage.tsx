import { routes } from "@/app/router/paths";
import { DeploymentStepLine } from "@/features/deployments/components/DeploymentStepLine";
import {
  useBuildActions,
  useBuildStart,
} from "@/features/deployments/hooks/useBuildActions";

import {
  canRebuild,
  isBuildImageMissing,
} from "@/features/deployments/buildActions";
import { isRegisteredBuild } from "@/features/deployments/deploymentEligibility";
import { useBuildRegistration } from "@/features/deployments/hooks/useBuildRegistration";
import { useBuild } from "@/features/deployments/hooks/useBuildQueries";
import { useDeployments } from "@/features/deployments/hooks/useDeploymentQueries";
import {
  DISPLAY_NAME_MAX_LENGTH,
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import { useBuildTrainingSources } from "@/features/training/hooks/useBuildTrainingSources";
import { useTrainingOutput } from "@/features/training/hooks/useTrainingOutput";
import {
  buildDeploymentPath,
  runDeploymentPath,
} from "@/features/deployments/navigation";
import { CodeDataFields } from "@/features/projects/components/CodeDataFields";
import { ModelArtifactFields } from "@/features/projects/components/ModelArtifactFields";
import { useModelProjects } from "@/features/projects/hooks/useModelProjects";
import { usePreview } from "@/features/projects/hooks/usePreview";
import type {
  BuildInputForm,
  CodeDataForm,
} from "@/features/projects/previewTypes";
import { getApiErrorMessage } from "@/shared/api/errors";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card } from "@/shared/components/ui/Card";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { Divider } from "@/shared/components/ui/Divider";
import { Input } from "@/shared/components/ui/Input";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Select, type SelectOption } from "@/shared/components/ui/Select";
import { TerminalViewer } from "@/shared/components/viewers/TerminalViewer";
import { useRuntimeLogStream } from "@/shared/hooks/useRuntimeLogStream";
import { toast } from "@/shared/lib/toastStore";

import { Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";

export default function BuildDeploymentPage() {
  const [params] = useSearchParams();
  return <BuildDeploymentContent key={params.toString()} />;
}

function BuildDeploymentContent() {
  const { t } = useTranslation("deployments");
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const projects = useModelProjects();
  const buildId = params.get("buildId");
  const build = useBuild(buildId);
  const [buildName, setBuildName] = useState("");
  const deployments = useDeployments();
  const buildDeployment = buildId
    ? deployments.data?.find((item) => item.build_id === buildId)
    : undefined;
  const activeProjectId =
    build.data?.project_id || params.get("projectId") || "";
  const activeModelKey = build.data?.source_job_id
    ? `training:${build.data.project_id}:${build.data.source_job_id}`
    : params.get("source") === "training" &&
        params.get("jobId") &&
        activeProjectId
      ? `training:${activeProjectId}:${params.get("jobId")}`
      : activeProjectId
        ? `preview:${activeProjectId}`
        : "";
  const preview = usePreview(activeProjectId);
  const jobs = useBuildTrainingSources();
  const projectMismatch = Boolean(
    build.data &&
    params.get("projectId") &&
    params.get("projectId") !== build.data.project_id,
  );
  const source = activeModelKey.startsWith("training:")
    ? "training"
    : "preview";
  const jobId = source === "training" ? activeModelKey.split(":")[2] : "";

  const logs = useRuntimeLogStream({
    source:
      build.data && buildId && !projectMismatch
        ? { kind: "build", id: buildId }
        : null,
    terminalStatuses: ["ready", "failed", "cancelled"],
  });

  const modelOptions = useMemo<SelectOption[]>(() => {
    const list: SelectOption[] = [];

    (projects.data?.models ?? []).forEach((project) => {
      list.push({
        value: `preview:${project.id}`,
        label: formatResourceLabel(project.name, project.id),
        badge: (
          <Badge variant="info" className="shrink-0">
            {t("workflow.previewBadge")}
          </Badge>
        ),
      });
    });

    const completedJobs = (jobs.data?.training_jobs ?? []).filter(
      (job) =>
        job.status === "completed" &&
        job.output_available &&
        Boolean(job.project_id) &&
        (projects.data?.models ?? []).some(
          (project) => project.id === job.project_id && project.is_active,
        ),
    );
    completedJobs.forEach((job) => {
      const project = projects.data?.models.find(
        (p) => p.id === job.project_id,
      );
      const jobLabel = formatResourceLabel(
        job.display_name ?? "",
        job.id,
      );
      const displayName = project ? `${project.name} · ${jobLabel}` : jobLabel;
      list.push({
        value: `training:${job.project_id}:${job.id}`,
        label: displayName,
        badge: (
          <Badge variant="success" className="shrink-0">
            {t("workflow.trainedBadge")}
          </Badge>
        ),
      });
    });

    return list;
  }, [projects.data?.models, jobs.data?.training_jobs, t]);

  const handleModelChange = (value: string) => {
    if (!value) {
      navigate(buildDeploymentPath(), { replace: true });
      return;
    }
    const [kind, projectId, trainingId] = value.split(":");
    navigate(
      buildDeploymentPath({
        projectId,
        source: kind === "training" ? "training" : "preview",
        jobId: trainingId,
      }),
      { replace: true },
    );
  };

  const selectedJob = useMemo(() => {
    if (source !== "training" || !jobId) return null;
    return (
      (jobs.data?.training_jobs ?? []).find(
        (j) => j.id === jobId && j.project_id === activeProjectId,
      ) || null
    );
  }, [source, jobId, activeProjectId, jobs.data?.training_jobs]);

  const trainingOutput = useTrainingOutput(
    source === "training" && selectedJob ? selectedJob.id : "",
  );

  const previewAssets = preview.data?.assets;
  const existingAssets = useMemo(() => {
    if (build.data) {
      const map: Record<string, string> = {};
      for (const asset of build.data.input_assets ?? []) {
        map[asset.kind === "training_output" ? "source_artifact" : asset.kind] =
          asset.name;
      }
      return map;
    }
    if (source === "preview" && previewAssets) {
      const map: Record<string, string> = {};
      previewAssets.forEach((asset) => {
        map[asset.kind] = asset.name;
      });
      return map;
    }
    if (source === "training" && selectedJob) {
      const map: Record<string, string> = {};
      const resolved = trainingOutput.data?.resolved_assets;
      if (resolved) {
        for (const [role, asset] of Object.entries(resolved)) {
          map[role] = asset.relative_path || asset.name;
        }
        return map;
      }
      if (selectedJob.model_artifact_uri) {
        map["source_artifact"] = selectedJob.model_artifact_uri;
      }
      for (const o of selectedJob.outputs) {
        if (o.kind === "model") map["source_artifact"] = o.relative_path;
        else if (o.kind === "source_code") map["source_code"] = o.relative_path;
        else if (o.kind === "reference_data")
          map["reference_data"] = o.relative_path;
        else if (o.kind === "metric") map["metrics"] = o.relative_path;
        else if (o.kind === "insight") map["model_insights"] = o.relative_path;
      }
      return map;
    }
    return {};
  }, [build.data, source, previewAssets, selectedJob, trainingOutput.data]);

  const previewFlavor = preview.data?.flavor;
  const previewFormat = preview.data?.artifact_format;
  const previewReqs = preview.data?.requirements_text;

  const modelForm = useMemo<BuildInputForm>(() => {
    if (build.data) {
      return {
        flavor: build.data.flavor,
        artifact_format:
          build.data.artifact_format === "mlflow_zip" ? "mlflow_zip" : "raw",
        requirements_text: build.data.requirements_snapshot,
        source_artifact: null,
      };
    }
    if (source === "training" && selectedJob) {
      return {
        flavor: selectedJob.model_flavor || "sklearn",
        artifact_format: "raw",
        requirements_text:
          trainingOutput.data?.build_requirements_text ??
          trainingOutput.data?.requirements_text ??
          selectedJob.requirements_text ??
          "",
        source_artifact: null,
        source_code_file: null,
        reference_data_file: null,
      };
    }
    return {
      flavor: previewFlavor || "sklearn",
      artifact_format: previewFormat || "raw",
      requirements_text: previewReqs || "",
      source_artifact: null,
      source_code_file: null,
      reference_data_file: null,
    };
  }, [
    build.data,
    source,
    selectedJob,
    previewFlavor,
    previewFormat,
    previewReqs,
    trainingOutput.data,
  ]);

  const codeDataForm = useMemo<CodeDataForm>(
    () => ({
      source_code_file: null,
      reference_data_file: null,
    }),
    [],
  );

  const { start, cancel } = useBuildStart((result) =>
    setParams({ projectId: result.project_id, buildId: result.id }),
  );
  const { rename: renameBuildMutation } = useBuildActions(activeProjectId);

  const startBuild = () => {
    const trimmedName = buildName.trim() || undefined;
    start.mutate(
      buildId
        ? { kind: "rebuild", id: buildId }
        : source === "training"
          ? {
              kind: "training",
              id: jobId,
              revision: selectedJob!.output_revision,
              displayName: trimmedName,
            }
          : {
              kind: "preview",
              id: activeProjectId,
              revision: preview.data!.revision,
              displayName: trimmedName,
            },
    );
  };

  const awaitingRegistrationRef = useRef(false);

  const register = useBuildRegistration(build.data);
  const imageMissing = isBuildImageMissing(build.data);
  const isRegistering =
    register.isPending ||
    (!imageMissing && build.data?.registration_status === "registering");

  useEffect(() => {
    if (!awaitingRegistrationRef.current || !build.data) return;

    if (
      isRegisteredBuild(build.data) &&
      build.data.deletion_state === "active"
    ) {
      awaitingRegistrationRef.current = false;
      toast.success(t("workflow.registerSuccess"));
      navigate(runDeploymentPath(build.data.project_id, build.data.id));
    } else if (
      build.data.registration_status === "failed" ||
      Boolean(build.data.registration_error)
    ) {
      awaitingRegistrationRef.current = false;
      toast.error(
        build.data.registration_error || t("workflow.registerFailed"),
      );
    }
  }, [build.data, navigate, t]);

  const handleRegister = () => {
    awaitingRegistrationRef.current = true;
    register.mutate(undefined, {
      onError: (err) => {
        awaitingRegistrationRef.current = false;
        toast.error(getApiErrorMessage(err, t("workflow.registerFailed")));
      },
    });
  };
  const error =
    start.error ||
    cancel.error ||
    build.error ||
    register.error ||
    projects.error ||
    jobs.error ||
    (source === "preview" && !buildId ? preview.error : null);

  const isBuilding =
    start.isPending ||
    Boolean(
      build.data &&
      ["pending", "queued", "building"].includes(build.data.status),
    );

  const isFinished = Boolean(
    build.data && ["ready", "failed", "cancelled"].includes(build.data.status),
  );
  const buildButtonDisabled =
    isRegistering ||
    Boolean(buildId && (!build.data || !canRebuild(build.data))) ||
    !activeProjectId ||
    (source === "training"
      ? !selectedJob?.output_available
      : !preview.data?.assets?.some(
          (asset) => asset.kind === "source_artifact",
        ));

  const statusBadge = build.data?.status ? (
    <Badge
      variant={
        imageMissing
          ? "warning"
          : build.data.status === "ready"
            ? "success"
            : build.data.status === "failed"
              ? "danger"
              : ["pending", "queued", "building"].includes(build.data.status)
                ? "info"
                : "warning"
      }
    >
      {imageMissing
        ? t("workflow.buildImageMissing")
        : t(`workflow.${build.data.status}`, build.data.status)}
    </Badge>
  ) : undefined;

  const buildActionButton = isBuilding
    ? {
        label: t("workflow.stopBuild"),
        icon: <Pause className="h-4 w-4" />,
        type: "danger" as const,
        loading: cancel.isPending,
        disabled:
          cancel.isPending ||
          !buildId ||
          start.isPending ||
          build.data?.deletion_state !== "active",
        onClick: () => cancel.mutate(buildId!),
      }
    : isFinished
      ? {
          label: t("workflow.rebuild"),
          icon: <RotateCcw className="h-4 w-4" />,
          type: "primary" as const,
          loading: start.isPending,
          disabled: buildButtonDisabled,
          onClick: () => startBuild(),
        }
      : {
          label: t("workflow.build"),
          icon: <Play className="h-4 w-4" />,
          type: "primary" as const,
          loading: start.isPending,
          disabled: buildButtonDisabled,
          onClick: () => startBuild(),
        };

  if (projectMismatch) {
    return (
      <Callout
        variant="danger"
        title={t("workflow.notFound")}
        description={t("workflow.invalidBuildProject")}
      />
    );
  }
  return (
    <PageStack fillHeight className="min-h-full w-full">
      <PageHeader
        title={t("workflow.buildDeployment")}
        description={t("workflow.buildDeploymentDescription")}
        breadcrumbs={[
          {
            label: t("navigation.deployment", { ns: "common" }),
            to: activeProjectId
              ? routes.projectDeployment(activeProjectId)
              : routes.deployment,
          },
          {
            label: build.data
              ? build.data.display_name || defaultDisplayName("build", build.data.id)
              : buildId
                ? buildId.slice(0, 8)
                : t("workflow.buildDeployment"),
          },
        ]}
        actions={
          build.data ? (
            <EditableResourceName
              name={
                build.data.display_name ||
                defaultDisplayName("build", build.data.id)
              }
              isDefaultName={
                build.data.is_default_name ?? !build.data.display_name
              }
              editable={build.data.deletion_state === "active"}
              isPending={renameBuildMutation.isPending}
              onSave={async (nextName) => {
                await renameBuildMutation.mutateAsync({
                  id: build.data.id,
                  displayName: nextName,
                });
                toast.success(t("workflow.buildNameUpdated"));
              }}
            />
          ) : undefined
        }
        back
      />

      <DeploymentStepLine
        currentStage="build"
        buildStatus={build.data?.status}
        imageMissing={imageMissing}
        registrationStatus={build.data?.registration_status}
        deploymentStatus={buildDeployment?.status}
        deploymentError={buildDeployment?.error_message}
      />

      <Card
        as="section"
        padding="lg"
        className="flex flex-1 flex-col gap-page"
      >
        {!buildId && (
          <Input
            label={t("workflow.buildName")}
            size="lg"
            maxLength={DISPLAY_NAME_MAX_LENGTH}
            placeholder={t("resourceName.placeholder", { ns: "common" })}
            value={buildName}
            onChange={(event) => setBuildName(event.target.value)}
            disabled={isBuilding || isRegistering}
          />
        )}

        <Select
          value={activeModelKey}
          required
          onChange={handleModelChange}
          label={t("workflow.selectModels")}
          placeholder={t("workflow.selectModels")}
          options={modelOptions}
          disabled={
            isBuilding || isRegistering || Boolean(buildId && !build.data)
          }
        />

        {Boolean(activeModelKey && activeProjectId) && (
          <CollapsibleSection
            title={t("workflow.modelDetails")}
            defaultOpen={false}
            contentClassName="flex flex-col gap-relaxed p-6"
          >
            <ModelArtifactFields
              form={modelForm}
              setField={() => {}}
              readOnly
              existingArtifactName={existingAssets.source_artifact}
              existingAssets={existingAssets}
            />
            <Divider />
            <CodeDataFields
              form={codeDataForm}
              project={null}
              readOnly
              existingSourceCodeName={existingAssets.source_code}
              existingReferenceDataName={existingAssets.reference_data}
              setField={() => {}}
            />
          </CollapsibleSection>
        )}

        <TerminalViewer
          bodyClassName="h-96 max-h-[45vh] min-h-72"
          badge={statusBadge}
          logs={logs.logs}
          actionButtons={[buildActionButton]}
        />

        {imageMissing && (
          <Callout
            variant="warning"
            title={t("workflow.buildImageMissing")}
            description={t("workflow.buildImageMissingHint")}
          />
        )}

        {build.data?.status === "ready" && !imageMissing && (
          <Callout
            variant="success"
            title={t("workflow.buildCompleted")}
            description={t("workflow.buildReadyHint")}
          />
        )}

        {build.data?.status === "failed" && (
          <Callout
            variant="danger"
            title={t("workflow.buildFailed")}
            description={
              build.data.error_message ||
              logs.error ||
              t("workflow.buildFailedHint")
            }
          />
        )}

        {build.data?.status === "cancelled" && (
          <Callout
            variant="warning"
            title={t("workflow.buildCancelled")}
            description={build.data.error_message || undefined}
          />
        )}

        {!imageMissing && build.data?.registration_status === "registering" && (
          <Callout
            variant="info"
            title={t("workflow.registering")}
            description={t("workflow.registrationInProgress")}
          />
        )}

        {Boolean(build.data?.registration_error) && (
          <Callout
            variant="danger"
            title={t("workflow.registrationFailed")}
            description={build.data?.registration_error}
          />
        )}

        {Boolean(error && build.data?.status !== "failed") && (
          <Callout
            variant="danger"
            title={t("workflow.failed")}
            description={getApiErrorMessage(error, t("workflow.failed"))}
          />
        )}

        {Boolean(logs.error && build.data?.status !== "failed") && (
          <Callout
            variant="danger"
            title={t("workflow.failed")}
            description={logs.error}
          />
        )}
      </Card>

      <div className="grid grid-cols-2 gap-4">
        <Button
          type="button"
          variant="secondary"
          fullWidth
          onClick={() => navigate(-1)}
        >
          {t("actions.cancel", { ns: "common" })}
        </Button>

        {isRegisteredBuild(build.data) ? (
          <Button
            type="button"
            variant="primary"
            fullWidth
            disabled={build.data?.deletion_state !== "active"}
            onClick={() =>
              navigate(runDeploymentPath(activeProjectId, buildId!))
            }
          >
            {t("workflow.openRunDeployment")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            fullWidth
            loading={isRegistering}
            disabled={
              build.data?.status !== "ready" ||
              imageMissing ||
              Boolean(build.data?.version_id) ||
              isRegistering ||
              build.data?.deletion_state !== "active"
            }
            onClick={handleRegister}
          >
            {t("workflow.register")}
          </Button>
        )}
      </div>
    </PageStack>
  );
}
