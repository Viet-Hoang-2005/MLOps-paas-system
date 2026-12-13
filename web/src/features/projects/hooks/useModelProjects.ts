import { projectListOptions } from "@/features/projects/queryOptions";
import { useQuery } from "@tanstack/react-query";

export function useModelProjects() {
  return useQuery({
    ...projectListOptions(),
    refetchInterval: 5000,
  });
}

export const useProjectList = () => useQuery(projectListOptions());
