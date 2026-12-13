import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { replayApi, replayStatus } from "@/features/experiments/api/replayApi";
import { experimentsQueryKeys as keys } from "@/features/experiments/queryKeys";
import type {
  ReplayCatalog,
  ReplaySession,
} from "@/features/experiments/types";

const active = (session: ReplaySession) =>
  !["completed", "failed", "stopped"].includes(session.state);
const canPoll = (error: unknown) =>
  ![401, 403, 404].includes(replayStatus(error) ?? 0);

export function useReplays(watch = false) {
  return useQuery({
    queryKey: keys.replays,
    queryFn: ({ signal }) => replayApi.list(signal),
    ...(watch && { staleTime: 0 }),
    refetchIntervalInBackground: false,
    refetchInterval: ({ state }) =>
      watch && canPoll(state.error) && state.data?.sessions.some(active)
        ? 5000
        : false,
  });
}

export function useReplay(id: string) {
  const client = useQueryClient();
  const queryKey = keys.replay(id);
  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const known =
        client.getQueryData<ReplaySession>(queryKey) ??
        client
          .getQueryData<ReplayCatalog>(keys.replays)
          ?.sessions.find((row) => row.id === id);
      const result = await replayApi.get(id, signal, known?.project_id);
      return known && known.version > result.version ? known : result;
    },
    staleTime: 0,
    refetchIntervalInBackground: false,
    refetchInterval: ({ state }) =>
      canPoll(state.error) && state.data && active(state.data) ? 5000 : false,
  });
}

export function useReplayCommand() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: replayApi.command,
    onSuccess: async (session) => {
      const queryKey = keys.replay(session.id);
      await client.cancelQueries({ queryKey });
      client.setQueryData<ReplaySession>(queryKey, (current) =>
        current && current.version > session.version ? current : session,
      );
      void client.invalidateQueries({ queryKey: keys.replays, exact: true });
    },
    onError: (error) => {
      if ([403, 404, 409].includes(replayStatus(error) ?? 0))
        return client.invalidateQueries({ queryKey: keys.replays });
    },
  });
}
