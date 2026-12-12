import { useAgents } from "@getpaseo/plugin/client";
import { useMemo } from "react";

// The ids of the agents Paseo shows running, in any workspace. One per panel
// or dialog, so rows look agents up in it instead of each reading every agent.
// An agent Paseo doesn't know (archived, or on another host) isn't in it.
export function useRunningAgentIds(): ReadonlySet<string> {
  const refs = useAgents({ where: (agent) => agent.status === "running" });
  return useMemo(() => new Set(refs.map((ref) => ref.id)), [refs]);
}
