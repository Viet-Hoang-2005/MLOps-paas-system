import { useQuery } from "@tanstack/react-query";
import { versionDetailOptions } from "@/features/evolution/queryOptions";

export const useVersionDetail = (id: string, enabled = Boolean(id)) =>
  useQuery({ ...versionDetailOptions(id), enabled });
