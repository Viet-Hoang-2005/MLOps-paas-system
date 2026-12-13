import { useEffect, useRef } from "react";
import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { registerBuild } from "@/features/deployments/api/lifecycleApi";
import { isRegisteredBuild } from "@/features/deployments/deploymentEligibility";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";
import { invalidateProject } from "@/features/projects/cache";
import type { Build } from "@/features/projects/types";

function refreshRegistration(client: QueryClient, build: Build) {
  void client.invalidateQueries({
    queryKey: deploymentQueryKeys.history(build.project_id),
  });
  if (isRegisteredBuild(build)) {
    void invalidateProject(client, build.project_id);
    void client.invalidateQueries({
      queryKey: evolutionQueryKeys.versions(build.project_id),
    });
  }
}

export function useBuildRegistration(build: Build | undefined) {
  const client = useQueryClient();
  const pending = useRef<string | null>(null);

  useEffect(() => {
    if (!build) return;
    if (build.registration_status === "registering") {
      pending.current = build.id;
    } else if (
      pending.current === build.id &&
      (isRegisteredBuild(build) || build.registration_status === "failed")
    ) {
      pending.current = null;
      refreshRegistration(client, build);
    }
  }, [build, client]);

  return useMutation({
    mutationFn: () => registerBuild(build!.id),
    onSuccess: async (result) => {
      const queryKey = deploymentQueryKeys.build(result.id);
      await client.cancelQueries({ queryKey, exact: true });
      pending.current =
        result.registration_status === "registering" ? result.id : null;
      client.setQueryData(queryKey, result);
      refreshRegistration(client, result);
    },
  });
}
