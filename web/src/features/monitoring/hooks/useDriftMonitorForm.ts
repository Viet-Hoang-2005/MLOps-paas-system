import { invalidateProject } from "@/features/projects/cache";
import {
  createDriftMonitoringJob,
  getMonitorReferenceText,
  updateDriftMonitoringJob,
} from "@/features/monitoring/api/driftApi";
import { driftQueryKeys } from "@/features/monitoring/queryKeys";
import {
  useDriftMonitor,
  useProductionData,
} from "@/features/monitoring/hooks/useDriftMonitoring";
import { useModelProject } from "@/features/projects/hooks/useModelProject";
import { useSnapshotText } from "@/features/projects/hooks/useProjectAssets";
import { versionQueryKeys } from "@/features/versions/queryKeys";
import { useModelProjects } from "@/features/projects/hooks/useModelProjects";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MAX_REFERENCE_DATA_BYTES } from "@/shared/api/s3Upload";
import { CSV_PREVIEW_BYTES, completeCsvPreview } from "@/shared/api/csvPreview";
import { defaultDisplayName } from "@/shared/lib/resourceName";

export const THRESHOLD_VALUES = [500, 1000, 2000, 5000, 10000, 20000];

export function useDriftMonitorForm(
  monitorId: string | undefined,
  requestedProjectId: string,
  onSaved: (projectId: string, savedMonitorId: string) => void,
) {
  const { t } = useTranslation("monitoring");
  const client = useQueryClient();
  const projects = useModelProjects();
  const existing = useDriftMonitor(monitorId);
  const deleting = Boolean(existing.data?.deletion_requested);
  const projectId = existing.data?.project_id || requestedProjectId;
  const project = useModelProject(projectId);
  const endpoint = project.data?.active_endpoint;
  const versionId = monitorId
    ? existing.data?.version_id
    : endpoint?.version_id;
  const isRunning = Boolean(
    endpoint?.deployment_status === "succeeded" &&
    endpoint.version_id === versionId,
  );
  const [threshold, setThreshold] = useState<number | null>(null);
  const [displayNameDraft, setDisplayNameDraft] = useState<string | null>(null);
  const [upload, setUpload] = useState<{
    file: File;
    versionId: string;
    id: string;
  } | null>(null);
  const [fileError, setFileError] = useState("");
  const [observedServing, setObservedServing] = useState<{
    projectId: string;
    versionId: string;
  } | null>(null);
  if (
    !monitorId &&
    projectId &&
    endpoint?.deployment_status === "succeeded" &&
    endpoint.version_id &&
    observedServing?.projectId !== projectId
  ) {
    setObservedServing({ projectId, versionId: endpoint.version_id });
  }
  const versionChanged = Boolean(
    !monitorId &&
    observedServing &&
    observedServing.projectId === projectId &&
    observedServing.versionId !== versionId,
  );
  const acknowledgeVersionChange = () => {
    setUpload(null);
    setFileError("");
    if (projectId && isRunning && versionId) {
      setObservedServing({ projectId, versionId });
    } else {
      setObservedServing(null);
    }
  };
  const hasReference = Boolean(project.data?.reference_data);
  const reference =
    !monitorId && !hasReference && upload && upload.versionId === versionId
      ? upload.file
      : null;
  const currentReference = useSnapshotText(
    projectId ?? "",
    !monitorId ? project.data?.reference_data?.download_url : undefined,
    project.data?.reference_data
      ? `${versionId}:reference:${project.data.reference_data.checksum}`
      : undefined,
    project.data?.reference_data?.size_bytes ?? null,
  );
  const monitorReference = useQuery({
    queryKey: driftQueryKeys.reference(monitorId ?? ""),
    queryFn: ({ signal }) => getMonitorReferenceText(monitorId!, signal),
    enabled: Boolean(monitorId && existing.data && !deleting),
  });
  const localReference = useQuery({
    queryKey: driftQueryKeys.uploadPreview(upload?.id ?? ""),
    queryFn: async () => {
      if (!reference) return "";
      if (reference.size <= CSV_PREVIEW_BYTES) return reference.text();
      return completeCsvPreview(await reference.slice(0, CSV_PREVIEW_BYTES).text());
    },
    enabled: Boolean(reference),
  });
  const referenceQuery = monitorId
    ? monitorReference
    : hasReference
      ? currentReference
      : localReference;
  const production = useProductionData(
    projectId && versionId ? projectId : undefined,
    versionId,
  );
  const triggerThreshold =
    threshold ?? existing.data?.trigger_threshold ?? 1000;
  const displayName =
    displayNameDraft ??
    (monitorId && existing.data
      ? existing.data.display_name || defaultDisplayName("monitor", monitorId)
      : "");
  const allowedThresholds = [
    ...new Set([...THRESHOLD_VALUES, triggerThreshold]),
  ].sort((a, b) => a - b);
  const loading =
    project.isLoading ||
    projects.isLoading ||
    Boolean(monitorId && existing.isLoading);
  const error = project.error || projects.error || existing.error;
  const canSave =
    !loading &&
    !error &&
    !fileError &&
    !deleting &&
    !versionChanged &&
    Boolean(versionId) &&
    (Boolean(monitorId) ||
      (isRunning && (hasReference || Boolean(reference)))) &&
    Number.isInteger(triggerThreshold) &&
    triggerThreshold > 0;
  const save = useMutation({
    mutationFn: () => {
      if (!canSave) throw new Error(t("createPage.referenceRequired"));
      const trimmedName = displayName.trim();
      const payload = {
        project_id: projectId,
        version_id: versionId!,
        trigger_threshold: triggerThreshold,
        reference_file: reference,
        ...(monitorId
          ? displayNameDraft !== null
            ? { display_name: trimmedName || null }
            : {}
          : trimmedName
            ? { display_name: trimmedName }
            : {}),
      };
      return monitorId
        ? updateDriftMonitoringJob({ ...payload, id: monitorId })
        : createDriftMonitoringJob(payload);
    },
    onSuccess: async (savedMonitor) => {
      await Promise.all([
        client.invalidateQueries({
          queryKey: driftQueryKeys.monitors(projectId),
        }),
        ...(monitorId ? [
          client.invalidateQueries({ queryKey: driftQueryKeys.detail(monitorId) }),
          client.invalidateQueries({ queryKey: driftQueryKeys.reference(monitorId) }),
        ] : []),
        ...(reference && versionId ? [
          invalidateProject(client, projectId),
          client.invalidateQueries({ queryKey: versionQueryKeys.snapshot(versionId) }),
          client.invalidateQueries({ queryKey: versionQueryKeys.referencePreview(versionId) }),
          client.invalidateQueries({ queryKey: versionQueryKeys.versions(projectId) }),
        ] : []),
      ]);
      onSaved(projectId, savedMonitor.id);
    },
  });
  return {
    projectId,
    versionId,
    projects,
    project,
    existing,
    deleting,
    production,
    displayName,
    setDisplayName: setDisplayNameDraft,
    triggerThreshold,
    allowedThresholds,
    reference,
    hasReference,
    referenceQuery,
    fileError,
    loading,
    error,
    canSave,
    versionChanged,
    acknowledgeVersionChange,
    save,
    dirty:
      !deleting &&
      existing.data !== null &&
      (threshold !== null || upload !== null || displayNameDraft !== null),
    setThreshold,
    setReference: (file: File | null) => {
      setFileError("");
      setUpload(null);
      if (!file) return;
      const lower = file.name.toLowerCase();
      if (
        !lower.endsWith(".csv") ||
        !file.size ||
        file.size > MAX_REFERENCE_DATA_BYTES
      ) {
        setFileError(t("createPage.invalidReference"));
        return;
      }
      if (isRunning && !hasReference && !monitorId)
        setUpload({ file, versionId: versionId!, id: crypto.randomUUID() });
    },
  };
}
