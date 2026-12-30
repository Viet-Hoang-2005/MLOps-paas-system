import { routes } from "@/app/router/paths";
import { WorkspaceRuntimeControls } from "@/features/training/components/WorkspaceRuntimeControls";
import { WorkspaceTerminal } from "@/features/training/components/WorkspaceTerminal";
import { useWorkspaceWrites } from "@/features/training/hooks/useWorkspaceWrites";
import { useWorkspaceStart } from "@/features/training/hooks/useWorkspaceStart";
import { useTrainingOutputActions } from "@/features/training/hooks/useTrainingOutput";
import { useTrainingInput } from "@/features/training/hooks/useTrainingInput";
import { useTrainingJobMetrics } from "@/features/training/hooks/useTrainingJobMetrics";
import { useTrainingWorkspace } from "@/features/training/hooks/useTrainingWorkspace";
import { useRenameTrainingWorkspace } from "@/features/training/hooks/useRenameTraining";
import {
  useWorkspaceJob,
  isActiveTrainingJob,
} from "@/features/training/hooks/useTrainingJob";
import { useTrainingRuntime } from "@/features/training/hooks/useTrainingRuntime";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  useBlocker,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Pause, Play, RotateCcw } from "lucide-react";
import { Button } from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Badge";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { Callout } from "@/shared/components/feedback/Callout";
import {
  DISPLAY_NAME_MAX_LENGTH,
  shortenResourceId,
  validateDisplayNameInput,
} from "@/shared/lib/resourceName";

import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { type SelectOption } from "@/shared/components/ui/Select";
import { getJobStatusVariant } from "@/features/training/lib/status";
import { type TerminalActionItem } from "@/shared/components/viewers/TerminalViewer";
import { useRuntimeLogStream } from "@/shared/hooks/useRuntimeLogStream";
import { useDocumentTitle } from "@/shared/hooks/useDocumentTitle";
import { getApiErrorMessage } from "@/shared/api/errors";
import { formatNumber } from "@/shared/i18n/formatters";
import { computeElapsed } from "@/shared/lib/formatDuration";
import { toast } from "@/shared/lib/toastStore";
import { getTrainingStartError } from "@/features/training/api/quotaErrors";

import { formatQuotaDuration } from "@/features/training/api/quotaFormatting";

import {
  WorkspaceEditor,
  WorkspaceEditorLoading,
  type WorkspaceEditorHandle,
} from "@/features/training/components/WorkspaceEditor";
import { TrainingJobDialog } from "@/features/training/components/TrainingJobDialog";
import { VariablesSecretDialog } from "@/features/training/components/VariablesDialog";

import type { TrainingJobFormValues } from "@/features/training/types";

const gpuKey = (item: { type: string; device_id?: string; model?: string }) =>
  item.type === "none" ? "none" : item.device_id || item.model || "gpu";

const formatDurationLive = (seconds: number | null | undefined): string => {
  if (seconds == null || seconds < 0) return "-";
  const s = Math.round(seconds);
  if (s === 0) return "0s";
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
};

const formatDurationLimit = (seconds: number | null | undefined): string => {
  if (seconds == null || seconds < 0) return "-";
  const s = Math.round(seconds);
  if (s === 0) return "0s";
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  if (mins > 0) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  return `${secs}s`;
};

const formatMegabytes = (
  megabytes: number | null | undefined,
  language: string,
): string => {
  if (megabytes == null) return "-";
  return megabytes >= 1024
    ? `${formatNumber(megabytes / 1024, language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} GiB`
    : `${formatNumber(Math.round(megabytes), language)} MiB`;
};

export default function TrainingWorkspacePage() {
  const { workspaceId = "" } = useParams();
  return <TrainingTrainingWorkspace key={workspaceId} />;
}

function TrainingTrainingWorkspace() {
  const { workspaceId = "", jobId = "" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation("training");
  const { t: tCommon } = useTranslation("common");
  const renameWorkspace = useRenameTrainingWorkspace();
  const [workspaceNameDraft, setWorkspaceNameDraft] = useState<string | null>(
    null,
  );
  const [workspaceNameError, setWorkspaceNameError] = useState("");
  const {
    workspaceQuery,
    refresh,
    update,
    run: startRun,
    cancel: cancelRun,
    invalidateJobs,
  } = useTrainingWorkspace(workspaceId);
  const { capsQuery, usageQuery } = useTrainingRuntime();

  const { remove: removeOutput } = useTrainingOutputActions();
  const usage = usageQuery.data;
  const [busy, setBusy] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [environmentOpen, setEnvironmentOpen] = useState(false);
  const [cpuId, setCpuId] = useState("");
  const [gpu, setGpu] = useState("none");
  const [runtime, setRuntime] = useState<number | null>(null);
  const [flavor, setFlavor] =
    useState<TrainingJobFormValues["model_flavor"]>("sklearn");
  const [saveError, setSaveError] = useState("");
  const [reset, setReset] = useState(0);
  const editor = useRef<WorkspaceEditorHandle>(null);
  const allowNavigation = useRef(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const write = useWorkspaceWrites();
  const initialized = useRef("");
  const jobQuery = useWorkspaceJob(workspaceId, jobId, true);
  const draft = workspaceQuery.data;
  const selectedJob = jobQuery.data;
  const savedWorkspaceName = draft
    ? draft.display_name || `workspace-${shortenResourceId(draft.id)}`
    : "";
  useDocumentTitle(
    savedWorkspaceName
      ? [savedWorkspaceName, tCommon("pageTitles.training")]
      : null,
  );
  const workspaceNameValue = workspaceNameDraft ?? savedWorkspaceName;
  const workspaceNameDirty =
    workspaceNameDraft !== null && workspaceNameDraft !== savedWorkspaceName;

  async function saveWorkspaceName() {
    if (!draft || renameWorkspace.isPending) return;
    const code = validateDisplayNameInput(workspaceNameValue);
    if (code === "empty") {
      setWorkspaceNameError(tCommon("resourceName.emptyError"));
      return;
    }
    if (code === "tooLong") {
      setWorkspaceNameError(
        tCommon("resourceName.maxLengthError", {
          max: DISPLAY_NAME_MAX_LENGTH,
        }),
      );
      return;
    }
    if (code === "controlChars") {
      setWorkspaceNameError(tCommon("resourceName.controlCharError"));
      return;
    }
    setWorkspaceNameError("");
    try {
      await renameWorkspace.mutateAsync({
        id: draft.id,
        displayName: workspaceNameValue.trim(),
      });
      setWorkspaceNameDraft(null);
      toast.success(t("studio.workspaceNameUpdated"));
    } catch (error) {
      setWorkspaceNameError(
        getApiErrorMessage(error, tCommon("resourceName.saveFailed")),
      );
    }
  }
  useEffect(() => {
    if (params.get("focus") === "terminal" && draft) {
      document
        .getElementById("training-terminal")
        ?.scrollIntoView({ block: "start" });
    }
  }, [params, draft]);
  const workspace = useMemo(
    () =>
      draft && selectedJob
        ? {
            ...draft,
            ...selectedJob,
            id: draft.id,
            entries: draft.entries,
            revision: selectedJob.input_revision ?? draft.revision,
            environment: selectedJob.environment,
            secrets: selectedJob.secrets,
            status: draft.status,
          }
        : draft,
    [draft, selectedJob],
  );
  const isDraft = !jobId && draft?.status === "ready";
  const selectedRun = jobId;
  const isPreparing =
    selectedJob?.status === "pending" && !selectedJob.submitted_at;
  const matchesWorkspaceRevision = Boolean(
    draft &&
    draft.entries.length > 0 &&
    selectedJob?.input_revision != null &&
    selectedJob.input_revision === draft.revision,
  );
  const useWorkspaceInput = Boolean(
    !jobId || isPreparing || matchesWorkspaceRevision,
  );
  const snapshotQuery = useTrainingInput(
    jobId,
    Boolean(selectedJob?.submitted_at && !useWorkspaceInput),
  );
  const hasActiveRun = Boolean(
    selectedJob?.submitted_at && isActiveTrainingJob(selectedJob),
  );
  const locked = busy || editorBusy || hasActiveRun || !isDraft;
  const logStream = useRuntimeLogStream({
    source: selectedJob?.submitted_at ? { kind: "training", id: jobId } : null,
    enabled: Boolean(selectedJob?.submitted_at),
    terminalStatuses: ["completed", "failed", "cancelled"],
  });
  const metricsQuery = useTrainingJobMetrics(
    jobId,
    hasActiveRun,
    selectedJob?.backend,
  );
  const latestMetric = hasActiveRun
    ? (metricsQuery.data?.latest ?? null)
    : null;

  const [liveElapsed, setLiveElapsed] = useState<number | null>(null);
  const startedAt = hasActiveRun
    ? selectedJob?.started_at ||
      selectedJob?.runtime_started_at ||
      selectedJob?.submitted_at
    : null;
  const initialElapsed = startedAt ? computeElapsed(startedAt) : null;
  const currentElapsed =
    liveElapsed ??
    (initialElapsed != null ? Math.max(0, Math.round(initialElapsed)) : null);

  useEffect(() => {
    if (!hasActiveRun || !startedAt) return;
    const intervalId = window.setInterval(() => {
      const elapsed = computeElapsed(startedAt);
      setLiveElapsed(elapsed != null ? Math.max(0, Math.round(elapsed)) : 0);
    }, 1000);
    return () => {
      window.clearInterval(intervalId);
      setLiveElapsed(null);
    };
  }, [hasActiveRun, startedAt]);
  const caps = capsQuery.data;
  const settingsScope = `${workspaceId}:${jobId}`;
  useEffect(() => {
    if (!workspace || !caps || initialized.current === settingsScope) return;
    initialized.current = settingsScope;
    const chosen = caps.cpu_profiles.find(
      (item) =>
        item.vcpu === workspace.vcpu && item.memory_mb === workspace.memory_mb,
    );
    setCpuId(
      chosen?.id ??
        (workspace.vcpu
          ? "unavailable"
          : ((
              caps.cpu_profiles.find((item) => item.id === "medium") ??
              caps.cpu_profiles[0]
            )?.id ?? "")),
    );
    setGpu(
      workspace.accelerator_type === "gpu"
        ? workspace.local_gpu_id || workspace.accelerator_model
        : "none",
    );
    setRuntime(
      workspace.max_runtime_seconds ??
        caps.runtime_options_seconds?.at(-1) ??
        86400,
    );
    setFlavor(workspace.model_flavor);
  }, [workspace, caps, settingsScope, jobId]);
  const cpu = caps?.cpu_profiles.find((item) => item.id === cpuId);
  const accelerators = useMemo(
    () => caps?.accelerators ?? [],
    [caps?.accelerators],
  );
  const accelerator = accelerators.find((item) => gpuKey(item) === gpu);
  const maxRuntime = runtime ?? caps?.runtime_options_seconds?.at(-1) ?? 86400;
  const settingsValue = useMemo(
    () =>
      cpu && accelerator
        ? {
            model_flavor: flavor,
            vcpu: cpu.vcpu,
            memory_mb: cpu.memory_mb,
            max_runtime_seconds: maxRuntime,
            accelerator_type: accelerator.type,
            accelerator_count: accelerator.type === "gpu" ? 1 : 0,
            accelerator_model: accelerator.model ?? "",
            local_gpu_id: accelerator.device_id ?? "",
          }
        : null,
    [cpu, accelerator, flavor, maxRuntime],
  );
  const configDirty = Boolean(
    isDraft &&
    settingsValue &&
    workspace &&
    !Object.entries(settingsValue).every(
      ([key, value]) => workspace[key as keyof typeof workspace] === value,
    ),
  );
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      (dirty || configDirty) &&
      !allowNavigation.current &&
      `${currentLocation.pathname}${currentLocation.search}` !==
        `${nextLocation.pathname}${nextLocation.search}`,
  );
  useEffect(() => {
    if (!dirty && !configDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, configDirty]);
  const { start: submitRun, isStarting } = useWorkspaceStart({
    enabled: isDraft,
    initialized,
    scope: settingsScope,
    settings: settingsValue,
    editor,
    write,
    refresh,
    update,
    run: startRun,
    onError: (error) =>
      setSaveError(error ? getApiErrorMessage(error, t("studio.failed")) : ""),
  });
  async function start() {
    if (!workspace || !cpu || !accelerator || !isDraft || isStarting()) return;
    setBusy(true);
    try {
      const job = await submitRun();
      if (!job) return;
      setDirty(false);
      setSaveError("");
      allowNavigation.current = true;
      navigate(
        "/dashboard/training/workspaces/" + workspaceId + "/job/" + job.id,
      );
      await refresh();
      void invalidateJobs();
    } catch (error) {
      void refresh();
      toast.error(getTrainingStartError(error, t, i18n.language));
    } finally {
      setBusy(false);
    }
  }
  async function stop() {
    setBusy(true);
    try {
      await cancelRun(jobId);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t("studio.failed")));
    } finally {
      setBusy(false);
    }
  }
  const formatRuntime = useCallback(
    (seconds: number) => {
      const totalMinutes = Math.round(seconds / 60);
      if (totalMinutes >= 60 && totalMinutes % 60 === 0) {
        const hours = totalMinutes / 60;
        return `${hours} ${hours === 1 ? t("studio.hour") : t("studio.hours")}`;
      }
      if (totalMinutes >= 60) {
        const hours = Math.floor(totalMinutes / 60);
        const mins = totalMinutes % 60;
        return `${hours} ${hours === 1 ? t("studio.hour") : t("studio.hours")} ${mins} ${t("studio.minutes")}`;
      }
      return `${totalMinutes} ${t("studio.minutes")}`;
    },
    [t],
  );

  const formatResourceUsage = useCallback(
    (keys: string[]) => {
      if (!usage?.resources) return null;
      const res = usage.resources.find((r) => keys.includes(r.resource));
      if (!res) return null;
      const used = formatQuotaDuration(res.used_seconds);
      const limit =
        res.limit_seconds != null
          ? formatQuotaDuration(res.limit_seconds)
          : t("quotaUnlimited", "Unlimited");
      return `${used} / ${limit}`;
    },
    [usage, t],
  );

  const cpuOptions = useMemo<SelectOption[]>(() => {
    if (selectedJob) {
      const cpuProfile = caps?.cpu_profiles.find(
        (p) =>
          p.vcpu === selectedJob.vcpu && p.memory_mb === selectedJob.memory_mb,
      );
      const resKeys = cpuProfile ? [`cpu_${cpuProfile.id}`, cpuProfile.id] : [];
      const hint = resKeys.length ? formatResourceUsage(resKeys) : null;
      return [
        {
          value: "snapshot",
          label: t("studio.cpuProfile", {
            cpu: selectedJob.vcpu,
            memory: selectedJob.memory_mb,
          }),
          hint: hint || undefined,
        },
      ];
    }
    return (caps?.cpu_profiles ?? []).map((item) => {
      const resKeys = [`cpu_${item.id}`, item.id];
      const hint = formatResourceUsage(resKeys);
      return {
        value: item.id,
        label: `${t(`studio.profiles.${item.id}`)} · ${t("studio.cpuProfile", { cpu: item.vcpu, memory: item.memory_mb })}`,
        hint: hint || undefined,
      };
    });
  }, [selectedJob, caps?.cpu_profiles, formatResourceUsage, t]);

  const selectedGpuLabel = useMemo(() => {
    if (!selectedJob) return "";
    if (selectedJob.local_gpu_id) {
      const dev = caps?.local_gpu?.devices.find(
        (d) => d.id === selectedJob.local_gpu_id,
      );
      const name = dev?.name ?? selectedJob.local_gpu_id;
      return dev?.memory_total_mib
        ? `${name} (${dev.memory_total_mib} MiB)`
        : name;
    }
    if (selectedJob.accelerator_model) {
      const model = selectedJob.accelerator_model;
      const vram = model === "t4" ? "16 GB" : model === "a10g" ? "24 GB" : "";
      return `NVIDIA ${model.toUpperCase()}${vram ? ` (${vram})` : ""}`;
    }
    return t("studio.cpuOnly");
  }, [selectedJob, caps?.local_gpu?.devices, t]);

  const gpuOptions = useMemo<SelectOption[]>(() => {
    if (selectedJob) {
      let resKeys: string[] = [];
      if (selectedJob.local_gpu_id) {
        resKeys = ["gpu_local", selectedJob.local_gpu_id, "local_gpu"];
      } else if (selectedJob.accelerator_model) {
        resKeys = [
          selectedJob.accelerator_model,
          `gpu_${selectedJob.accelerator_model}`,
        ];
      }
      const hint = resKeys.length ? formatResourceUsage(resKeys) : null;
      return [
        { value: "snapshot", label: selectedGpuLabel, hint: hint || undefined },
      ];
    }
    return accelerators.map((item) => {
      const val = gpuKey(item);
      if (item.type === "none") {
        return { value: val, label: t("studio.cpuOnly") };
      }
      let resKeys: string[] = [];
      let label: string;
      if (item.device_id) {
        const dev = caps?.local_gpu?.devices.find(
          (d) => d.id === item.device_id,
        );
        const name = dev?.name ?? item.device_id;
        const vram = dev?.memory_total_mib
          ? ` (${dev.memory_total_mib} MiB)`
          : "";
        label = `${name}${vram}`;
        resKeys = ["gpu_local", item.device_id, "local_gpu"];
      } else {
        const model = item.model;
        const vram = model === "t4" ? "16 GB" : model === "a10g" ? "24 GB" : "";
        label = `NVIDIA ${model === "t4" ? "T4" : model === "a10g" ? "A10G" : (model ?? "GPU")}${vram ? ` (${vram})` : ""} x1`;
        if (model) {
          resKeys = [model, `gpu_${model}`];
        }
      }
      const hint = resKeys.length ? formatResourceUsage(resKeys) : null;
      return {
        value: val,
        label,
        hint: hint || undefined,
      };
    });
  }, [
    selectedJob,
    selectedGpuLabel,
    accelerators,
    caps?.local_gpu?.devices,
    formatResourceUsage,
    t,
  ]);

  const runtimeOptions = useMemo<SelectOption[]>(() => {
    if (selectedJob) {
      return [
        {
          value: String(selectedJob.max_runtime_seconds),
          label:
            selectedJob.max_runtime_seconds == null
              ? t("statuses.loading", { ns: "common" })
              : formatRuntime(selectedJob.max_runtime_seconds),
        },
      ];
    }
    return (caps?.runtime_options_seconds ?? []).map((seconds) => ({
      value: String(seconds),
      label: formatRuntime(seconds),
    }));
  }, [selectedJob, caps?.runtime_options_seconds, formatRuntime, t]);

  const frameworkOptions = useMemo<SelectOption[]>(() => {
    const flavors: Array<TrainingJobFormValues["model_flavor"]> = [
      "sklearn",
      "xgboost",
      "pytorch",
      "tensorflow",
    ];
    return flavors.map((value) => ({
      value,
      label: t(`flavors.${value}`, { ns: "common" }),
    }));
  }, [t]);

  const cpuLimitCores =
    latestMetric?.cpu_limit_cores ?? workspace?.vcpu ?? cpu?.vcpu;
  const cpuUsedCores =
    latestMetric?.cpu_percent != null && cpuLimitCores != null
      ? Number(((latestMetric.cpu_percent / 100) * cpuLimitCores).toFixed(1))
      : null;
  const cpuUsageValue =
    latestMetric?.cpu_percent != null
      ? `${formatNumber(Math.round(latestMetric.cpu_percent), i18n.language)}%`
      : "-";
  const cpuUsageHelper =
    cpuLimitCores != null
      ? cpuUsedCores != null
        ? `${formatNumber(cpuUsedCores, i18n.language, { maximumFractionDigits: 1 })} / ${cpuLimitCores} vCPU`
        : `- / ${cpuLimitCores} vCPU`
      : t("studio.metrics.waiting");
  const cpuUsageTone =
    latestMetric?.cpu_percent != null && latestMetric.cpu_percent > 85
      ? "warning"
      : "default";

  const totalRamMb =
    latestMetric?.memory_limit_mb ??
    workspace?.memory_mb ??
    workspace?.memory_mb ??
    cpu?.memory_mb;
  const ramUsageValue =
    latestMetric?.memory_percent != null
      ? `${formatNumber(Math.round(latestMetric.memory_percent), i18n.language)}%`
      : latestMetric?.memory_used_mb != null && totalRamMb != null
        ? `${formatNumber(Math.round((latestMetric.memory_used_mb / totalRamMb) * 100), i18n.language)}%`
        : "-";
  const ramUsageHelper =
    totalRamMb != null
      ? latestMetric?.memory_used_mb != null
        ? `${formatMegabytes(latestMetric.memory_used_mb, i18n.language)} / ${formatMegabytes(totalRamMb, i18n.language)}`
        : `- / ${formatMegabytes(totalRamMb, i18n.language)}`
      : t("studio.metrics.waiting");
  const ramUsageTone =
    latestMetric?.memory_percent != null && latestMetric.memory_percent > 85
      ? "warning"
      : "default";

  const hasGpu = Boolean(
    workspace?.accelerator_type === "gpu" ||
    workspace?.local_gpu_id ||
    workspace?.accelerator_model ||
    (gpu && gpu !== "none"),
  );
  const totalGpuVramMb = useMemo(() => {
    if (selectedJob?.local_gpu_id) {
      const dev = caps?.local_gpu?.devices.find(
        (d) => d.id === selectedJob.local_gpu_id,
      );
      return dev?.memory_total_mib ?? null;
    }
    if (accelerator?.device_id) {
      const dev = caps?.local_gpu?.devices.find(
        (d) => d.id === accelerator.device_id,
      );
      return dev?.memory_total_mib ?? null;
    }
    const model = selectedJob?.accelerator_model || accelerator?.model;
    if (model === "t4") return 16384;
    if (model === "a10g") return 24576;
    return null;
  }, [selectedJob, accelerator, caps?.local_gpu?.devices]);

  const totalVramMb = latestMetric?.gpu_memory_total_mb ?? totalGpuVramMb;
  const gpuUsageValue = hasGpu
    ? latestMetric?.gpu_percent != null
      ? `${formatNumber(Math.round(latestMetric.gpu_percent), i18n.language)}%`
      : "-"
    : t("studio.cpuOnly");
  const gpuUsageHelper = hasGpu
    ? latestMetric?.gpu_memory_used_mb != null && totalVramMb != null
      ? `${formatMegabytes(latestMetric.gpu_memory_used_mb, i18n.language)} / ${formatMegabytes(totalVramMb, i18n.language)}`
      : totalVramMb != null
        ? `- / ${formatMegabytes(totalVramMb, i18n.language)}`
        : selectedGpuLabel || t("studio.metrics.waiting")
    : t("studio.metrics.noGpuAssigned");
  const gpuUsageTone =
    latestMetric?.gpu_percent != null && latestMetric.gpu_percent > 85
      ? "warning"
      : "default";

  const totalMaxRuntime = workspace?.max_runtime_seconds ?? maxRuntime ?? 86400;
  const runtimePct =
    currentElapsed != null && totalMaxRuntime > 0
      ? Math.min(100, Math.round((currentElapsed / totalMaxRuntime) * 100))
      : 0;
  const runtimeProgressValue = `${formatNumber(runtimePct, i18n.language)}%`;
  const runtimeProgressHelper = `${formatDurationLive(currentElapsed ?? 0)} / ${formatDurationLimit(totalMaxRuntime)}`;
  const runtimeProgressTone = runtimePct > 90 ? "warning" : "default";

  const isJobActive = Boolean(
    selectedJob?.submitted_at && isActiveTrainingJob(selectedJob),
  );
  const currentStatus = selectedJob?.status ?? workspace?.status;
  const statusBadge = currentStatus ? (
    <Badge variant={getJobStatusVariant(currentStatus)}>
      {isPreparing
        ? t("studio.preparingInput")
        : t(`detail.statuses.${currentStatus}`, currentStatus)}
    </Badge>
  ) : undefined;

  const runActionButton: TerminalActionItem = isJobActive
    ? {
        label: t("studio.stop"),
        icon: <Pause className="h-4 w-4" />,
        type: "danger",
        loading: busy && selectedJob?.status === "cancelling",
        disabled: busy || selectedJob?.status === "cancelling",
        onClick: () => void stop(),
      }
    : {
        label: t("studio.run"),
        icon: <Play className="h-4 w-4" />,
        type: "primary",
        loading: busy,
        disabled:
          locked ||
          Boolean(saveError) ||
          !caps?.enabled ||
          !cpu ||
          !accelerator ||
          !workspace?.entry_point,
        onClick: () => void start(),
      };

  const handleBack = () => navigate(routes.training);

  const breadcrumbs = [
    {
      label: t("navigation.modelTraining", { ns: "common" }),
      to: routes.training,
    },
    ...(workspaceId
      ? [
          {
            label: workspaceId.slice(0, 8),
            to: jobId ? routes.trainingWorkspace(workspaceId) : undefined,
          },
        ]
      : []),
    ...(jobId ? [{ label: jobId.slice(0, 8) }] : []),
  ];

  if (workspaceQuery.isError || jobQuery.isError)
    return (
      <PageStack fillHeight>
        <PageHeader
          title={t("studio.title")}
          description={t("studio.description")}
          breadcrumbs={breadcrumbs}
          back
          onBack={handleBack}
        />
        <Placeholder
          variant="error"
          description={getApiErrorMessage(
            workspaceQuery.error || jobQuery.error,
            t("studio.failed"),
          )}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                void workspaceQuery.refetch();
                if (jobId) void jobQuery.refetch();
              }}
            >
              {t("studio.reload")}
            </Button>
          }
        />
      </PageStack>
    );
  if (!workspace || (jobId && !selectedJob))
    return (
      <PageStack>
        <PageHeader
          title={t("studio.title")}
          description={t("studio.description")}
          breadcrumbs={breadcrumbs}
          back
          onBack={handleBack}
        />
        <WorkspaceEditorLoading />
      </PageStack>
    );

  return (
    <PageStack>
      <PageHeader
        title={t("studio.title")}
        description={t("studio.description")}
        breadcrumbs={breadcrumbs}
        back
        onBack={handleBack}
        actions={
          <Button
            className="h-10"
            variant="secondary"
            icon={<RotateCcw className="h-4 w-4" />}
            onClick={() => setHistoryOpen(true)}
          >
            {t("workspaceHistory.open", { count: draft?.job_count ?? 0 })}
          </Button>
        }
      />
      {jobId && selectedJob && (
        <div className="flex flex-col gap-group">
          <Callout
            variant="info"
            title={t("studio.readOnlySnapshotTitle")}
            description={t("studio.readOnlySnapshotDesc")}
            action={
              <Button
                size="md"
                variant="primary"
                onClick={() => navigate(routes.trainingWorkspace(workspaceId))}
              >
                {t("studio.openEditableWorkspace")}
              </Button>
            }
          />
        </div>
      )}
      {!jobId && draft && (
        <Card padding="md" className="flex flex-col gap-tight">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <Input
                size="md"
                label={t("studio.workspaceName")}
                placeholder={tCommon("resourceName.placeholder")}
                maxLength={DISPLAY_NAME_MAX_LENGTH + 16}
                disabled={renameWorkspace.isPending || draft.status === "deleting"}
                value={workspaceNameValue}
                error={workspaceNameError || undefined}
                onChange={(event) => {
                  setWorkspaceNameDraft(event.target.value);
                  if (workspaceNameError) setWorkspaceNameError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && workspaceNameDirty) {
                    event.preventDefault();
                    void saveWorkspaceName();
                  } else if (event.key === "Escape") {
                    setWorkspaceNameDraft(null);
                    setWorkspaceNameError("");
                  }
                }}
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                size="md"
                variant="secondary"
                disabled={!workspaceNameDirty || renameWorkspace.isPending}
                onClick={() => {
                  setWorkspaceNameDraft(null);
                  setWorkspaceNameError("");
                }}
              >
                {tCommon("actions.cancel")}
              </Button>
              <Button
                type="button"
                size="md"
                loading={renameWorkspace.isPending}
                disabled={!workspaceNameDirty || renameWorkspace.isPending}
                onClick={() => void saveWorkspaceName()}
              >
                {tCommon("actions.save")}
              </Button>
            </div>
          </div>
        </Card>
      )}
      <WorkspaceRuntimeControls
        locked={locked}
        unavailable={capsQuery.isError}
        fields={[
          {
            key: "cpu",
            value: selectedJob ? "snapshot" : (cpu?.id ?? ""),
            options: cpuOptions,
            onChange: setCpuId,
          },
          {
            key: "gpu",
            value: selectedJob ? "snapshot" : gpu,
            options: gpuOptions,
            onChange: setGpu,
          },
          {
            key: "runtime",
            value: String(selectedJob?.max_runtime_seconds ?? maxRuntime),
            options: runtimeOptions,
            onChange: (value) => setRuntime(Number(value)),
          },
          {
            key: "framework",
            value: selectedJob?.model_flavor ?? flavor,
            options: frameworkOptions,
            onChange: (value) => setFlavor(value as typeof flavor),
          },
        ]}
      />
      {!useWorkspaceInput &&
      selectedJob?.submitted_at &&
      snapshotQuery.isError ? (
        <Placeholder
          variant="error"
          compact
          description={t("studio.failed")}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void snapshotQuery.refetch()}
            >
              {t("studio.reload")}
            </Button>
          }
        />
      ) : (
        <WorkspaceEditor
          key={`${useWorkspaceInput ? "workspace" : selectedRun}:${reset}`}
          ref={editor}
          loading={Boolean(
            !useWorkspaceInput &&
            selectedJob?.submitted_at &&
            snapshotQuery.isLoading,
          )}
          workspace={workspace}
          entries={
            useWorkspaceInput
              ? (draft?.entries ?? [])
              : (snapshotQuery.data?.entries ?? [])
          }
          inputSource={useWorkspaceInput ? "workspace" : "snapshot"}
          outputs={selectedJob?.outputs ?? []}
          entryPoint={selectedJob?.entry_point ?? workspace.entry_point}
          runId={jobId || undefined}
          readOnly={!isDraft}
          externallyBusy={busy}
          onRefresh={refresh}
          write={write}
          onDirty={setDirty}
          onBusy={setEditorBusy}
          onOpenEnvironment={() => setEnvironmentOpen(true)}
          onDeleteOutputs={async () => {
            if (selectedJob) {
              await removeOutput(workspaceId, selectedJob.id);
              await jobQuery.refetch();
              await refresh();
            }
          }}
        />
      )}
      <WorkspaceTerminal
        badge={statusBadge}
        logs={logStream.logs}
        preparing={isPreparing}
        actions={[runActionButton]}
        summaries={
          hasActiveRun
            ? [
                {
                  value: cpuUsageValue,
                  helper: cpuUsageHelper,
                  tone: cpuUsageTone,
                },
                {
                  value: ramUsageValue,
                  helper: ramUsageHelper,
                  tone: ramUsageTone,
                },
                {
                  value: gpuUsageValue,
                  helper: gpuUsageHelper,
                  tone: gpuUsageTone,
                },
                {
                  value: runtimeProgressValue,
                  helper: runtimeProgressHelper,
                  tone: runtimeProgressTone,
                },
              ]
            : undefined
        }
      />
      {isDraft && saveError && (
        <div className="flex flex-col gap-inline">
          <Callout variant="danger" description={saveError} />
          <Button variant="secondary" onClick={() => window.location.reload()}>
            {t("studio.reload")}
          </Button>
        </div>
      )}
      {selectedJob?.error_message && (
        <Callout variant="danger" description={selectedJob.error_message} />
      )}
      {selectedJob?.status === "failed" && !selectedJob.submitted_at && (
        <Button
          onClick={() =>
            navigate(`/dashboard/training/workspaces/${workspaceId}`)
          }
        >
          {t("workspaceHistory.currentWorkspace")}
        </Button>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Button
          type="button"
          variant="secondary"
          fullWidth
          onClick={() => navigate("/dashboard/training")}
        >
          {t("actions.close", { ns: "common" })}
        </Button>
        <Button
          type="button"
          variant="primary"
          fullWidth
          disabled={
            selectedJob?.status !== "completed" ||
            !selectedJob.output_available ||
            selectedJob.deletion_pending
          }
          onClick={() =>
            navigate(
              `/dashboard/training/workspaces/${workspaceId}/job/${jobId}/project`,
            )
          }
        >
          {t("studio.next")}
        </Button>
      </div>
      {historyOpen && (
        <TrainingJobDialog
          workspaceId={workspaceId}
          currentJobId={jobId || undefined}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {environmentOpen && (
        <VariablesSecretDialog
          workspace={workspace}
          readOnly={Boolean(jobId)}
          write={write}
          onRefresh={refresh}
          onClose={() => setEnvironmentOpen(false)}
        />
      )}
      <ConfirmDialog
        open={blocker.state === "blocked"}
        title={t("fields.unsavedChanges", { ns: "common" })}
        description={t("studio.discard")}
        confirmText={t("actions.cancel", { ns: "common" })}
        tone="danger"
        onCancel={() => {
          if (blocker.state === "blocked") blocker.reset();
        }}
        onConfirm={() => {
          setDirty(false);
          setReset((current) => current + 1);
          if (blocker.state === "blocked") blocker.proceed();
        }}
      />
    </PageStack>
  );
}
