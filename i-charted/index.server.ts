import type { PluginServerContext } from "@getpaseo/plugin/server";
import { CHART_PROMPT } from "./server/prompt.ts";

export default function contribute(server: PluginServerContext) {
  // Added at each launch and never saved on the agent, so removing the plugin removes it.
  // A background agent has no chat to draw in.
  return server.addHook("agent.open.before", async ({ request }) => {
    if (request.background || request.purpose === "history") return undefined;
    return { ...request, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), CHART_PROMPT] };
  });
}
