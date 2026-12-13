import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "@/features/deployments/api/lifecycleApi";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";
import type { Build } from "@/features/projects/types";
import { useBuildRegistration } from "./useBuildRegistration";

afterEach(() => vi.restoreAllMocks());

it.each(["immediate", "poll", "failed"])(
  "refreshes versions once on confirmed registration (%s)",
  async (mode) => {
    const client = new QueryClient();
    const versions = evolutionQueryKeys.versions("a");
    client.setQueryData(versions, []);
    const build = {
      id: "build",
      project_id: "a",
      registration_status: "unregistered",
    } as Build;
    const pending: Build = { ...build, registration_status: "registering" };
    const registered: Build = {
      ...build,
      registration_status: "registered",
      version_id: "v",
    };
    vi.spyOn(api, "registerBuild").mockResolvedValue(
      mode === "immediate" ? registered : pending,
    );
    const { result, rerender } = renderHook(
      (current: Build) => useBuildRegistration(current),
      {
        initialProps: build,
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await act(async () => {
      await result.current.mutateAsync();
    });
    if (mode !== "immediate") {
      rerender(pending);
      expect(client.getQueryState(versions)?.isInvalidated).toBe(false);
      rerender(
        mode === "failed"
          ? { ...build, registration_status: "failed" }
          : registered,
      );
    }
    expect(client.getQueryState(versions)?.isInvalidated).toBe(
      mode !== "failed",
    );
    client.setQueryData(versions, []);
    rerender({ ...registered });
    expect(client.getQueryState(versions)?.isInvalidated).toBe(false);
  },
);
