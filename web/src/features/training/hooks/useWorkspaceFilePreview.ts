import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getRunFile } from "@/features/training/api/trainingApi";
import { downloadRunOutput } from "@/features/training/api/trainingOutputApi";
import {
  downloadWorkspaceSelection,
  readEntry,
} from "@/features/training/api/workspaceApi";
import { completeCsvPreview, readCsvPreview } from "@/shared/api/csvPreview";
import { downloadOriginal } from "@/shared/api/files";
import { isReadableFile } from "@/features/training/lib/workspaceFiles";
import { saveDownload } from "@/features/training/lib/downloadSelection";
import { getApiErrorMessage } from "@/shared/api/errors";
import { toast } from "@/shared/lib/toastStore";
import type {
  TrainingWorkspace,
  WorkspaceEntry,
} from "@/features/training/workspaceTypes";
import type { TrainingOutput } from "@/features/training/types";

interface PreviewInput {
  scope: string;
  file?: WorkspaceEntry;
  runId?: string;
  useSnapshotInput: boolean;
  sampledInput: boolean;
  selectedOutputNode: TrainingOutput | null;
}

export function useWorkspaceFilePreview({
  scope,
  file,
  runId,
  useSnapshotInput,
  sampledInput,
  selectedOutputNode,
}: PreviewInput) {
  const { t } = useTranslation("training");
  const [contents, setContents] = useState<Record<string, string>>({});
  const [outputContents, setOutputContents] = useState<Record<string, string>>(
    {},
  );
  // Load input file content
  useEffect(() => {
    if (
      !file ||
      file.kind === "folder" ||
      contents[`${scope}:${file.path}`] !== undefined
    )
      return;
    let alive = true;
    void (
      useSnapshotInput && runId
        ? getRunFile(runId, file.path).then((content) =>
            sampledInput ? completeCsvPreview(content) : content,
          )
        : readEntry(file)
    )
      .then((content) => {
        if (alive) {
          setContents((current) => ({
            ...current,
            [`${scope}:${file.path}`]: content,
          }));
        }
      })
      .catch((error) => {
        if (alive) toast.error(getApiErrorMessage(error, t("studio.failed")));
      });
    return () => {
      alive = false;
    };
  }, [file, runId, useSnapshotInput, sampledInput, scope, contents, t]);

  // Load output file content if readable
  useEffect(() => {
    if (
      !selectedOutputNode ||
      !runId ||
      !isReadableFile(
        selectedOutputNode.relative_path,
        selectedOutputNode.size_bytes,
      )
    )
      return;
    if (outputContents[`${runId}:${selectedOutputNode.id}`] !== undefined)
      return;
    let alive = true;
    void downloadRunOutput(runId, selectedOutputNode.id)
      .then(async (url) => {
        if (/\.csv$/i.test(selectedOutputNode.relative_path))
          return readCsvPreview(url, selectedOutputNode.size_bytes);
        const res = await fetch(url);
        if (!res.ok) throw new Error("Failed to fetch output file");
        const text = /\.(png|jpe?g)$/i.test(selectedOutputNode.relative_path)
          ? await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = reject;
              void res
                .blob()
                .then((blob) => reader.readAsDataURL(blob))
                .catch(reject);
            })
          : await res.text();
        return text;
      })
      .then((text) => {
        if (alive) {
          setOutputContents((prev) => ({
            ...prev,
            [`${runId}:${selectedOutputNode.id}`]: text,
          }));
        }
      })
      .catch((error) => {
        if (alive) toast.error(getApiErrorMessage(error, t("studio.failed")));
      });
    return () => {
      alive = false;
    };
  }, [selectedOutputNode, runId, outputContents, t]);

  return { contents, setContents, outputContents, setOutputContents };
}

interface DownloadInput {
  workspace: TrainingWorkspace;
  runId?: string;
  useSnapshotInput: boolean;
  readOnly: boolean;
  selected: string | null;
  selectedOutput: string | null;
  outputs: TrainingOutput[];
  canDownloadInput: boolean;
  canDownloadOutput: boolean;
  cleanDraft: () => Promise<TrainingWorkspace>;
}

export function workspaceDownloads({
  workspace,
  runId,
  useSnapshotInput,
  readOnly,
  selected,
  selectedOutput,
  outputs,
  canDownloadInput,
  canDownloadOutput,
  cleanDraft,
}: DownloadInput) {
  async function download() {
    if (!canDownloadInput) return;
    if (useSnapshotInput && runId) {
      if (!selected) {
        await downloadOriginal(`/training-jobs/${runId}/input/download/`, {
          delivery: "direct",
        });
        return;
      }
      saveDownload(await downloadWorkspaceSelection(runId, "input", selected));
      return;
    }
    const current = readOnly ? workspace : await cleanDraft();
    if (
      selected &&
      current.entries.some(
        (entry) => entry.path === selected && entry.kind !== "folder",
      )
    ) {
      await downloadOriginal(
        `/training-workspaces/${workspace.id}/input/download/`,
        {
          delivery: "direct",
          path: selected,
          revision: current.revision,
        },
      );
      return;
    }
    saveDownload(
      await downloadWorkspaceSelection(
        workspace.id,
        "input",
        selected,
        current.revision,
      ),
    );
  }

  async function handleDownloadOutput(item?: TrainingOutput | null) {
    if (!canDownloadOutput) return;
    const jobId = runId ?? workspace.id;
    const path = item?.relative_path ?? selectedOutput;
    if (path && outputs.some((output) => output.relative_path === path)) {
      await downloadOriginal(`/training-jobs/${jobId}/outputs/download/`, {
        delivery: "direct",
        path,
      });
      return;
    }
    saveDownload(await downloadWorkspaceSelection(jobId, "outputs", path));
  }

  return { download, handleDownloadOutput };
}
