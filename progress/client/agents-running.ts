import { useAgents } from "@getpaseo/plugin/client";

// Whether Paseo shows any of these agents running, in any workspace. An agent
// Paseo doesn't know (archived, or on another host) counts as not running.
export function useAnyAgentRunning(agentIds: readonly string[]): boolean {
  return useAgents({ where: (agent) => agent.status === "running" && agentIds.includes(agent.id) }).length > 0;
}
