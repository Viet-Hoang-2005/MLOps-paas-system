import { QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import * as catalog from "@/features/projects/api/projectApi";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { removeVersionCache } from "@/features/evolution/cache";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";
import { cacheAssignment } from "@/features/training/cache";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import type { TrainingJob } from "@/features/training/types";
import { invalidatePreview, removeProjectCache } from "./cache";
import { projectQueryKeys as keys } from "./queryKeys";
import { projectListOptions } from "./queryOptions";

it("invalidates preview without touching running attributes or other projects", async () => {
  const client = new QueryClient();
  const preview = keys.previewAttributes("a");
  const running = keys.runningAttributes("a", "v");
  const other = keys.previewAttributes("b");
  for (const key of [preview, running, other]) client.setQueryData(key, {});
  await invalidatePreview(client, "a");
  expect(client.getQueryState(preview)?.isInvalidated).toBe(true);
  expect(client.getQueryState(running)?.isInvalidated).toBe(false);
  await client.invalidateQueries({ queryKey: keys.attributes("a") });
  expect(client.getQueryState(running)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
});

it.each(["new", "existing"])(
  "refreshes shared project and job caches on %s assignment",
  async (id) => {
    const client = new QueryClient();
    const job = {
      id: "job",
      workspace_id: "ws",
      project_id: id,
    } as TrainingJob;
    const affected = [
      projectListOptions().queryKey,
      keys.detail(id),
      trainingQueryKeys.assignmentJobs("ws"),
      trainingQueryKeys.workspaceJobs("ws"),
      trainingQueryKeys.modelOutput(job.id),
      deploymentQueryKeys.jobs(),
    ];
    for (const key of affected) client.setQueryData(key, []);
    client.setQueryData(trainingQueryKeys.input(job.id), "snapshot");
    await cacheAssignment(client, job, id);
    for (const key of affected)
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryData(trainingQueryKeys.job(job.id))).toEqual(job);
    expect(
      client.getQueryData(trainingQueryKeys.workspaceJob("ws", job.id)),
    ).toEqual(job);
    expect(
      client.getQueryState(trainingQueryKeys.input(job.id))?.isInvalidated,
    ).toBe(false);
  },
);

it("evicts only the deleted version and project", async () => {
  const client = new QueryClient();
  for (const id of ["a", "b"]) {
    client.setQueryData(evolutionQueryKeys.versions(id), [{ id }]);
    client.setQueryData(evolutionQueryKeys.snapshot(id), { id });
    client.setQueryData(evolutionQueryKeys.referencePreview(id), "csv");
    client.setQueryData(keys.detail(id), { id });
  }
  await removeVersionCache(client, "a", ["a"]);
  expect(
    client.getQueryData(evolutionQueryKeys.referencePreview("a")),
  ).toBeUndefined();
  expect(client.getQueryData(evolutionQueryKeys.snapshot("a"))).toBeUndefined();
  expect(client.getQueryState(keys.detail("a"))?.isInvalidated).toBe(true);
  await removeProjectCache(client, "a");
  expect(client.getQueryData(keys.detail("a"))).toBeUndefined();
  expect(client.getQueryState(keys.detail("b"))?.isInvalidated).toBe(false);
  expect(client.getQueryData(evolutionQueryKeys.snapshot("b"))).toEqual({
    id: "b",
  });
});

it("shares an in-flight project list request across observers", async () => {
  const client = new QueryClient();
  const list = vi
    .spyOn(catalog, "listModelProjects")
    .mockResolvedValue({ models: [] });
  try {
    await Promise.all([
      client.fetchQuery(projectListOptions()),
      client.fetchQuery(projectListOptions()),
    ]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(keys.list())).toEqual({ models: [] });
  } finally {
    list.mockRestore();
  }
});
