import { useRpc } from "@getpaseo/plugin/client";
import type { RpcOutput } from "@getpaseo/plugin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type DashboardResult, getDashboard } from "../shared/rpc";

type FetchDashboard = (input: { workspaceId: string; workspaceDirectory: string; since?: string }) => Promise<RpcOutput<typeof getDashboard>>;

export const POLL_MS = 3_000;

// A host before 1.24.0 also calls a ticket stuck once it passes its estimate.
function withoutOverdue(result: DashboardResult): DashboardResult {
  const stuck = result.dashboard.stuck.filter((item) => (item.kind as string) !== "overdue");
  return stuck.length === result.dashboard.stuck.length ? result : { ...result, dashboard: { ...result.dashboard, stuck } };
}

// `previous` is what the cache already holds. Polls send its version, and an
// "unchanged" reply keeps that same object, so nothing re-renders.
export function dashboardQueryOptions(
  fetchDashboard: FetchDashboard,
  hostId: string,
  workspaceId: string,
  directory: string | null,
  previous?: () => DashboardResult | undefined,
  onScreen = true,
) {
  return {
    queryKey: ["progress", "dashboard", hostId, workspaceId, directory],
    queryFn: async (): Promise<DashboardResult> => {
      const last = previous?.();
      const result = await fetchDashboard({ workspaceId, workspaceDirectory: directory!, ...(last ? { since: last.version } : {}) });
      return "unchanged" in result && last ? last : withoutOverdue(result as DashboardResult);
    },
    enabled: Boolean(directory) && onScreen,
    staleTime: POLL_MS,
    refetchInterval: POLL_MS,
  };
}

export function useDashboard(hostId: string, workspaceId: string, directory: string | null, onScreen = true) {
  const fetchDashboard = useRpc(getDashboard);
  const queryClient = useQueryClient();
  const options = dashboardQueryOptions(
    fetchDashboard,
    hostId,
    workspaceId,
    directory,
    () => queryClient.getQueryData<DashboardResult>(options.queryKey),
    onScreen,
  );
  return useQuery(options);
}
