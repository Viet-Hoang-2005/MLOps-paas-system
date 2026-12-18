import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "@/features/deployments/api/deploymentApi";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import type { Deployment } from "@/features/deployments/types";
import { projectQueryKeys } from "@/features/projects/queryKeys";
import { useStopDeployment } from "./useStopDeployment";

afterEach(() => vi.restoreAllMocks());

function renderStop() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    client,
    ...renderHook(
      (id: string | undefined) => useStopDeployment("project", id),
      {
    initialProps: "deployment",
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    ),
  };
}

it("invalidates the project and waits for runtime cleanup after accepting Stop", async () => {
  const stopping: Deployment = {
    id: "deployment",
    build_id: "build",
    version_id: "version",
    backend: "argo",
    status: "stopped",
    stopped_at: null,
    error_message: "",
  };
  const stop = vi.spyOn(api, "stopDeployment").mockResolvedValue(stopping);
  const get = vi.spyOn(api, "getDeployment").mockResolvedValue(stopping);
  const { client, result, rerender } = renderStop();
  const project = projectQueryKeys.detail("project");
  client.setQueryData(project, {});

  act(() => result.current.openDialog());
  expect(result.current.dialog.open).toBe(true);
  act(() => result.current.dialog.onConfirm());
  await waitFor(() => expect(get).toHaveBeenCalledWith("deployment"));
  rerender(undefined);

  expect(stop).toHaveBeenCalledWith("deployment");
  expect(client.getQueryState(project)?.isInvalidated).toBe(true);
  expect(result.current.stopping).toBe(true);
  act(() => {
    client.setQueryData(deploymentQueryKeys.deployment("deployment"), {
      ...stopping,
      stopped_at: "2026-12-18T10:00:00Z",
    });
  });
  await waitFor(() => expect(result.current.stopping).toBe(false));
});

it("does not stop another deployment when the active target changes", () => {
  const stop = vi.spyOn(api, "stopDeployment");
  const { result, rerender } = renderStop();
  act(() => result.current.openDialog());
  rerender("replacement");

  expect(result.current.dialog.open).toBe(false);
  act(() => result.current.dialog.onConfirm());
  expect(stop).not.toHaveBeenCalled();
});
