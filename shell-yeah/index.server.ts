import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import {
  agentOf,
  attachItems,
  fetchTurn,
  hasInvisibleCharacters,
  latestAssistantText,
  proposeFromReply,
  scanProposals,
  sendToClaude,
  sendVia,
  withHandoffPrompt,
  type AttachDeps,
} from "./server/claude.ts";
import { createLogStore, defaultLogRoot } from "./server/logs.ts";
import { createRunRegistry, type Publish } from "./server/runs.ts";
import { commandFinder } from "./server/shells.ts";
import { attachSearch, dismiss, fullOutput, input, scan, send, start, stop, suggest, tail } from "./shared/rpc.ts";
import { RUN_KIND, RUN_VERSION, cardIdOf } from "./shared/row.ts";

// `refetch` also updates the ref's agent, so `cwd` is set after it.
async function latestTurn(agentId: string, ctx: PluginHandlerContext) {
  const ref = ctx.paseo.agents.ref(agentId);
  const turn = await fetchTurn((options) => ref.timeline.refetch(options), null);
  if (!ref.cwd) throw new Error("Paseo doesn't have this agent loaded.");
  return { cwd: ref.cwd, turn };
}

function writer(paseo: PluginHandlerContext["paseo"]): Publish {
  return async (agentId, row) => {
    await paseo.agents.ref(agentId).timeline.append({ type: "plugin", id: cardIdOf(row), kind: RUN_KIND, version: RUN_VERSION, data: row });
  };
}

export default function contribute(server: PluginServerContext & { paseo?: PluginHandlerContext["paseo"] }) {
  // Paseo 0.23 closes the caller connection when the RPC returns, before the command exits.
  const runs = createRunRegistry({ background: server.paseo && writer(server.paseo), now: Date.now, env: process.env });
  const forCaller = (ctx: PluginHandlerContext) => runs.forCaller(writer(ctx.paseo));
  const sendCounts = new Map<string, number>();
  const logs = createLogStore({ root: defaultLogRoot() });
  const saved: AttachDeps["saved"] = new Map();
  void logs.prune().catch(() => undefined);

  server.handle(start, async (params, ctx) => {
    if (params.origin === "claude" && hasInvisibleCharacters(params.command)) {
      throw new Error("This suggestion contains invisible characters. Type the command yourself in /sh.");
    }
    return forCaller(ctx).start(params);
  });
  server.handle(stop, ({ runId, force }) => (runs.stop(runId, force), { ok: true as const }));
  server.handle(input, ({ runId, keys }) => (runs.input(runId, keys), { ok: true as const }));
  server.handle(tail, ({ runId, lines, since, waitMs }) => runs.tail(runId, lines, since, waitMs));
  server.handle(fullOutput, ({ runId }) => runs.fullText(runId));
  server.handle(send, (params, ctx) => sendToClaude({ runs: forCaller(ctx), logs, agent: agentOf(ctx.paseo), send: sendVia(ctx.paseo), sendCounts }, params));
  server.handle(attachSearch, async ({ query }) => ({ items: await attachItems({ runs, logs, saved }, query) }));
  server.handle(dismiss, async (params, ctx) => {
    await forCaller(ctx).dismiss(params);
    return { ok: true as const };
  });

  // `/sh` with no command: look at Claude's latest reply again, this time counting plain shell blocks.
  server.handle(scan, async ({ agentId }, ctx) => {
    const { cwd, turn } = await latestTurn(agentId, ctx);
    const { found, proposed } = await proposeFromReply({ registry: forCaller(ctx), agentId, cwd, turn, mode: "any" });
    if (found === 0) throw new Error("The last reply has no commands to run. Type /sh and a command to run one.");
    if (proposed === 0) throw new Error("Those commands are already in the chat.");
    return { found: proposed };
  });

  server.handle(suggest, async ({ agentId }, ctx) => {
    const { cwd, turn } = await latestTurn(agentId, ctx);
    return { commands: scanProposals(latestAssistantText(turn.timeline), "all", commandFinder(process.env, cwd)) };
  });

  // New agents only: one tagged block in the system prompt, merged after whatever is there.
  server.addHook("agent.create.before", async ({ request }) => ({
    ...request,
    config: { ...request.config, systemPrompt: withHandoffPrompt(request.config.systemPrompt) },
  }));

  // Every agent: a finished turn that handed the user a command gets one proposal card per command.
  server.addHook("agent.turn.after", async (event, ctx) => {
    if (event.outcome.kind !== "completed") return;
    const ref = ctx.paseo.agents.ref(event.agent.id);
    const turn = await fetchTurn((options) => ref.timeline.refetch(options), event.turnId).catch(() => null);
    if (!turn) return;
    await proposeFromReply({ registry: forCaller(ctx), agentId: event.agent.id, cwd: event.agent.cwd, turn, mode: "marked" });
  });

  // An archived chat is done with: its saved logs go with it. Archiving a workspace archives its chats.
  server.addHook("agent.archive.after", ({ agent }) => logs.forget(agent.id));

  return () => runs.shutdown();
}
