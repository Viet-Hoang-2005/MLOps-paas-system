import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import type {
  TrainingJob,
  TrainingJobModelOutputSummary,
} from "@/features/training/types";
import * as assignment from "@/features/training/api/trainingAssignmentApi";
import * as outputApi from "@/features/training/api/trainingOutputApi";
import * as workspace from "@/features/training/api/workspaceApi";
import {
  buildAssignmentProjectPayload,
  buildAssignmentSelectionPayload,
  trainingOutputOptions,
} from "@/features/training/lib/trainingOutputOptions";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import { useAssignTrainingOutput } from "./useTrainingAssignment";

it("retries assignment using saved Output without uploading unchanged snapshot data twice and syncs caches", async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(useAssignTrainingOutput, { wrapper });
  const initial = { output_revision: 4 } as TrainingJobModelOutputSummary;
  const saved = { output_revision: 5 } as TrainingJobModelOutputSummary;
  const assignedJob = {
    id: "job",
    workspace_id: "workspace",
    project_id: "project",
  } as TrainingJob;
  const download = vi
    .spyOn(workspace, "downloadWorkspaceSelection")
    .mockResolvedValue({
      blob: new Blob(["a,b"]),
      filename: "reference.csv",
    });
  const patch = vi.spyOn(outputApi, "patchModelOutput").mockResolvedValue(saved);
  const assign = vi
    .spyOn(assignment, "assignTrainingProject")
    .mockRejectedValueOnce(new Error("assignment failed"))
    .mockResolvedValueOnce(assignedJob);
  const request = {
    jobId: "job",
    output: initial,
    source: { reference_data: "data/reference.csv" },
    removeAssets: [],
    project: { project_id: "project" },
    selection: { modelId: "model", artifacts: {}, files: {} },
    onOutputSaved: vi.fn(),
  };
  try {
    await expect(result.current(request)).rejects.toThrow("assignment failed");
    expect(client.getQueryData(trainingQueryKeys.modelOutput("job"))).toEqual(
      saved,
    );
    await result.current({ ...request, output: saved });
    expect(download).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenLastCalledWith(
      "job",
      5,
      request.project,
      request.selection,
    );
    expect(client.getQueryData(trainingQueryKeys.job("job"))).toEqual(
      assignedJob,
    );
  } finally {
    vi.restoreAllMocks();
    client.clear();
  }
});

it("classifies outputs and builds new-project and artifact selection payloads cleanly", () => {
  const baseAsset = {
    checksum: "sha256:test",
    content_type: "application/octet-stream",
    created_at: "2026-01-01T00:00:00Z",
  };
  const options = trainingOutputOptions([
    {
      ...baseAsset,
      id: "m1",
      name: "model.pkl",
      kind: "model",
      relative_path: "Model/model.pkl",
      size_bytes: 512,
      metadata: { group: "model" },
    },
    {
      ...baseAsset,
      id: "meta1",
      name: "metrics.json",
      kind: "metric",
      relative_path: "Metadata/metrics.json",
      size_bytes: 128,
      metadata: { group: "metadata" },
    },
    {
      ...baseAsset,
      id: "cal1",
      name: "calibration.json",
      kind: "file",
      relative_path: "Metadata/calibration.json",
      size_bytes: 256,
      metadata: { group: "metadata" },
    },
    {
      ...baseAsset,
      id: "tr1",
      name: "pipeline.skops",
      kind: "file",
      relative_path: "Metadata/pipeline.skops",
      size_bytes: 2048,
      metadata: { group: "metadata" },
    },
  ]);

  expect(options.modelOptions.map((o) => o.value)).toEqual(["m1"]);
  expect(options.metadataOptions.map((o) => o.value)).toEqual([
    "meta1",
    "cal1",
  ]);
  expect(options.calibrationOptions.map((o) => o.value)).toEqual(["cal1"]);
  expect(options.transformerOptions.map((o) => o.value)).toEqual(["tr1"]);

  expect(
    buildAssignmentProjectPayload({
      projectId: "new",
      newId: "uuid-1",
      name: "Fraud Model",
      description: "v1",
      access: "private",
    }),
  ).toEqual({
    new_project: {
      id: "uuid-1",
      name: "Fraud Model",
      description: "v1",
      access_mode: "private",
    },
  });

  const uploaded = new File(["{}"], "schema.json", {
    type: "application/json",
  });
  expect(
    buildAssignmentSelectionPayload({
      modelId: "m1",
      slots: ["metrics", "input_schema", "calibration"],
      modes: { metrics: "metadata", input_schema: "upload", calibration: "none" },
      choices: { metrics: "meta1" },
      files: { input_schema: uploaded },
    }),
  ).toEqual({
    modelId: "m1",
    artifacts: { metrics: "meta1" },
    files: { input_schema: uploaded },
  });
});
