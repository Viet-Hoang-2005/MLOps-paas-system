import { queryOptions } from "@tanstack/react-query";
import {
  getModelProject,
  listModelProjects,
} from "@/features/projects/api/projectApi";
import { projectQueryKeys } from "./queryKeys";

export const projectListOptions = () =>
  queryOptions({
    queryKey: projectQueryKeys.list(),
    queryFn: listModelProjects,
  });

export const projectDetailOptions = (id: string) =>
  queryOptions({
    queryKey: projectQueryKeys.detail(id),
    queryFn: () => getModelProject(id),
  });
