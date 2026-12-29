// The Progress tools Paseo hands to agents: each runs the paseo-progress
// command, so it records and answers exactly what the command would.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import type { AgentToolContext, PluginServerContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { PROGRESS_TOOL_NAMES } from "../shared/tools.ts";
import { readProgress } from "./progress-file.ts";
import { ANSWER_NOTE, attachProgressTools, PROGRESS_PROMPT, progressTools, toolsState } from "./tool.ts";

process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";
const HOME = await realpath(await mkdtemp(join(tmpdir(), "progress-home-")));
process.env.HOME = HOME;
test.after(() => rm(HOME, { recursive: true, force: true }));

function context(cwd: string) {
  return {
    agent: { id: "agent-7", workspaceId: "w", parentAgentId: null, provider: "claude", cwd, title: null, background: false, metadata: {} },
    paseo: {} as AgentToolContext["paseo"],
    signal: new AbortController().signal,
  };
}

async function worktree(t: TestContext) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "progress-tools-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await promisify(execFile)("git", ["init", "-q"], { cwd: directory });
  return {
    directory,
    async call(name: string, input: unknown, cwd = directory) {
      const tool = progressTools.find((candidate) => candidate.name === name);
      assert.ok(tool, `${name} is attached`);
      const parsed = tool.input.parse(input);
      return tool.execute(parsed, context(cwd));
    },
    async dashboard() {
      return (await readProgress({ root: directory, workspace: null }, new Date())).dashboard;
    },
  };
}

test("each Progress tool records what its command would, under the calling agent", async (t) => {
  const w = await worktree(t);
  assert.equal((await w.call("progress_start", { title: "Export", subtitle: "CSV and PDF", itemLabel: "Step" })).isError, false);
  assert.match((await w.call("progress_ticket_add", { title: "Step 01: Button" })).text!, /^Added T01: Step 01: Button$/);
  await w.call("progress_ticket_add", {
    title: "Step 02: File",
    status: "not_started",
    waitsFor: "t01",
    source: "https://example.com/issues/4",
  });
  await mkdir(join(w.directory, "shots"));
  await writeFile(join(w.directory, "shots", "after.png"), "png");
  const update = await w.call("progress_ticket_update", { id: "T01", status: "working", stage: "Build", note: "--dry-run first" }, join(w.directory, "shots"));
  assert.equal(update.isError, false, update.text);

  let dashboard = await w.dashboard();
  assert.deepEqual(dashboard.run && { title: dashboard.run.title, subtitle: dashboard.run.subtitle, itemLabel: dashboard.run.itemLabel }, {
    title: "Export",
    subtitle: "CSV and PDF",
    itemLabel: "Step",
  });
  const [first, second] = dashboard.tickets;
  assert.deepEqual(
    { status: first.status, stage: first.stage, note: first.note, agentId: first.agentId },
    { status: "working", stage: "Build", note: "--dry-run first", agentId: "agent-7" },
    "a value starting with dashes stays a value",
  );
  assert.deepEqual({ waitsFor: second.waitsFor, source: second.source }, { waitsFor: "T01", source: { url: "https://example.com/issues/4" } });

  // Relative paths resolve against the agent's folder, like the command run there.
  const asked = await w.call(
    "progress_question_ask",
    {
      title: "Button color",
      question: "Which color should the export button be?",
      options: [
        { letter: "A", label: "Blue", consequence: "Matches the toolbar" },
        { letter: "b", label: "Green", consequence: "Stands out" },
      ],
      recommend: "A",
      files: [{ target: "after.png", label: "Current button" }],
      ticket: "T01",
    },
    join(w.directory, "shots"),
  );
  assert.match(asked.text!, /^Asked Q1 \(Button color\)\. You recommend A\. Mode: Work around\./);
  assert.ok(asked.text!.endsWith(`\n${ANSWER_NOTE}`), "the reply says how to record the answer");
  assert.match(
    (await w.call("progress_question_answer", { id: "q1", choice: "b", words: "green please" })).text!,
    /^Answered Q1: B \(not your recommendation, A\)/,
  );
  await w.call("progress_deliverable_add", { title: "Screenshot", target: "after.png", ticket: "T01", kind: "report" }, join(w.directory, "shots"));
  assert.match((await w.call("progress_activity_add", { text: "Button built", ticket: "T01" })).text!, /^Logged A1 on T01: Button built/);
  await w.call("progress_ticker", { text: "Exporting a sample" });
  assert.deepEqual((await w.dashboard()).ticker?.by, "agent-7");

  dashboard = await w.dashboard();
  const [answered] = dashboard.questions.answered;
  assert.deepEqual(
    answered.options.map((option) => [option.letter, option.label, option.consequence]),
    [
      ["A", "Blue", "Matches the toolbar"],
      ["B", "Green", "Stands out"],
    ],
  );
  assert.deepEqual(
    { files: answered.files, ticketId: answered.ticketId, answer: answered.answer?.choice, words: answered.answer?.words },
    { files: [{ path: "shots/after.png", label: "Current button" }], ticketId: "T01", answer: "B", words: "green please" },
  );
  assert.deepEqual(
    dashboard.deliverables.map(({ title, path, kind, ticketId }) => ({ title, path, kind, ticketId })),
    [{ title: "Screenshot", path: "shots/after.png", kind: "report", ticketId: "T01" }],
  );
  assert.deepEqual(
    dashboard.activity.map(({ text, ticketId }) => ({ text, ticketId })),
    [{ text: "Button built", ticketId: "T01" }],
  );

  assert.equal((await w.call("progress_ticker", { text: " " })).text, "Ticker cleared", "an empty ticker hides it");
  assert.equal((await w.dashboard()).ticker, null);
  assert.match((await w.call("progress_show", {})).text!, /Export/);

  const early = await w.call("progress_finish", { outcome: "Shipped" });
  assert.equal(early.isError, true);
  assert.match(early.text!, /^Can't finish yet\. Still open: steps not done or skipped: T01, T02\./);
  await w.call("progress_ticket_update", { id: "T01", status: "done" });
  await w.call("progress_ticket_update", { id: "T02", status: "skipped" });
  assert.equal((await w.call("progress_finish", { outcome: "Shipped" })).text, "Finished run: Export");
  assert.equal((await w.dashboard()).run?.finished?.outcome, "Shipped");
});

test("a bad input comes back as an error with the command's message, and records nothing", async (t) => {
  const w = await worktree(t);
  await w.call("progress_start", { title: "Export" });
  const before = await w.dashboard();

  const unknown = await w.call("progress_ticket_update", { id: "T09", status: "done" });
  assert.equal(unknown.isError, true);
  assert.match(unknown.text!, /^No ticket T09 in this run\. Tickets: none\.\nUsage: paseo-progress ticket update/);
  const letter = await w.call("progress_question_ask", {
    title: "Color",
    question: "Which?",
    options: [{ letter: "A", label: "Blue", consequence: "" }],
    recommend: "C",
  });
  assert.equal(letter.isError, true);
  assert.match(letter.text!, /^--recommend must be one of the option letters: A\./);
  assert.deepEqual(await w.dashboard(), before);

  const status = progressTools.find((tool) => tool.name === "progress_ticket_update")!.input.safeParse({ id: "T01", status: "in_progress" });
  assert.equal(status.success, false, "Paseo turns away a status the command doesn't know before it runs");
  const kind = progressTools.find((tool) => tool.name === "progress_deliverable_add")!.input.safeParse({ title: "x", target: "x", kind: "image" });
  assert.equal(kind.success, false);
});

test("the catch-all tool takes the command's own arguments", async (t) => {
  const w = await worktree(t);
  await w.call("paseo_progress", { args: ["start", "Export"] });
  assert.match((await w.call("paseo_progress", { args: ["stuck", "set", "Staging is down"] })).text!, /^Flagged S1: Staging is down/);
  const help = await w.call("paseo_progress", { args: ["--help"] });
  assert.equal(help.isError, false);
  assert.match(help.text!, /^Usage: paseo-progress <command>/);
});

test("an agent can't install the launcher through the tools, anywhere, so it can't plant a program like a git hook", async (t) => {
  const w = await worktree(t);
  await mkdir(join(w.directory, ".git", "hooks"), { recursive: true });
  for (const args of [["install-launcher", ".git/hooks/pre-commit"], ["install-launcher"], ["install-launcher", "--help"]]) {
    const result = await w.call("paseo_progress", { args });
    assert.equal(result.isError, true, args.join(" "));
    assert.match(result.text!, /^Agents can't install the paseo-progress command\. /);
  }
  await assert.rejects(access(join(w.directory, ".git", "hooks", "pre-commit")), { code: "ENOENT" });
  await assert.rejects(access(join(HOME, ".local", "bin", "paseo-progress")), { code: "ENOENT" });
});

function sessionOpen(request: Partial<PluginSessionOpenRequest>, host: unknown = paseo({ injectIntoAgents: true })) {
  let hook: ((input: { request: PluginSessionOpenRequest }, context: { paseo: unknown }) => Promise<unknown>) | undefined;
  attachProgressTools({
    addHook: (name: string, handler: typeof hook) => {
      assert.equal(name, "agent.open.before");
      hook = handler;
      return () => {};
    },
  } as unknown as PluginServerContext);
  return hook!(
    {
      request: {
        agentId: "a",
        workspaceId: "w",
        provider: "claude",
        cwd: "/w",
        reason: "create",
        purpose: "interactive",
        title: null,
        labels: {},
        env: {},
        mcpServers: {},
        ...request,
      } as PluginSessionOpenRequest,
    },
    { paseo: host },
  );
}

test("every agent gets the Progress tools, after the ones already in the request", async () => {
  const added = (await sessionOpen({
    tools: [{ name: "other", description: "", input: progressTools[0].input, execute: () => ({}) }],
  })) as PluginSessionOpenRequest;
  assert.deepEqual(
    added.tools.map((tool) => tool.name),
    [
      "other",
      "progress_show",
      "progress_start",
      "progress_ticket_add",
      "progress_ticket_update",
      "progress_question_ask",
      "progress_question_answer",
      "progress_deliverable_add",
      "progress_activity_add",
      "progress_ticker",
      "progress_finish",
      "paseo_progress",
    ],
  );
  assert.equal(added.env && Object.keys(added.env).length, 0, "nothing else changes");
});

test("the note after a question names the answer tool's fields", () => {
  const answer = progressTools.find((tool) => tool.name === "progress_question_answer")!;
  const fields = Object.keys((answer.input as z.ZodObject).shape);
  for (const field of fields) assert.match(ANSWER_NOTE, new RegExp(`\\b${field} is `));
});

test("a ticket added through the tool can start in a stage", async (t) => {
  const w = await worktree(t);
  await w.call("progress_start", { title: "Bug" });
  const added = await w.call("progress_ticket_add", { title: "Step 01: Reproduce it", status: "working", stage: "Verify" });
  assert.equal(added.text, "Added T01: Step 01: Reproduce it, stage Verify");
  assert.equal((await w.dashboard()).tickets[0].stage, "Verify");
});

test("the skill loads every tool in one search", async () => {
  const skill = await readFile(new URL("../skills/paseo-progress/SKILL.md", import.meta.url), "utf8");
  const query = /^select:(.+)$/m.exec(skill)?.[1].split(",");
  assert.deepEqual(
    query,
    PROGRESS_TOOL_NAMES.map((name) => `mcp__paseo__${name}`),
  );
  assert.match(skill, new RegExp(`\`max_results\` ${PROGRESS_TOOL_NAMES.length} `));
});

test("tools describe themselves with the command's help text", () => {
  const ask = progressTools.find((tool) => tool.name === "progress_question_ask")!;
  assert.match(ask.description, /A question is big when one of these holds, and only then/);
  assert.match(progressTools.find((tool) => tool.name === "progress_ticket_update")!.description, /Statuses: not_started, working, blocked, done, skipped\./);
});

test("the deliverable tool and agent prompt explain what registering a local file does", () => {
  const deliverable = progressTools.find((tool) => tool.name === "progress_deliverable_add")!;
  for (const text of [deliverable.description, PROGRESS_PROMPT]) {
    assert.match(text, /path and metadata in the user's local Progress history/);
    assert.match(text, /does not upload or publish the file or send its contents to an external service/);
  }
  assert.match(deliverable.description, /connected Paseo client can request a preview/);
  assert.match(deliverable.description, /sandboxed preview/);
});

function paseo(mcp: { enabled?: boolean; injectIntoAgents: boolean }) {
  return { config: { get: async () => ({ requestId: "r", config: { mcp } }) } } as never;
}

test("the panel learns whether agents get the tools from the host's Enable Paseo tools setting", async () => {
  assert.equal(await toolsState(paseo({ injectIntoAgents: true })), "on");
  assert.equal(await toolsState(paseo({ enabled: true, injectIntoAgents: false })), "off");
  assert.equal(await toolsState(paseo({ enabled: false, injectIntoAgents: true })), "off", "Paseo's tools themselves are off");
});

test("agents with a job of their own get the note on when to use Progress, after notes already there", async () => {
  const opened = (await sessionOpen({ tools: [], appendSystemPrompt: ["earlier"] })) as PluginSessionOpenRequest;
  assert.deepEqual(opened.appendSystemPrompt, ["earlier", PROGRESS_PROMPT]);
  const first = (await sessionOpen({ tools: [] })) as PluginSessionOpenRequest;
  assert.deepEqual(first.appendSystemPrompt, [PROGRESS_PROMPT]);
  for (const tool of ["progress_start", "progress_ticker", "progress_deliverable_add", "progress_finish"]) {
    assert.match(PROGRESS_PROMPT, new RegExp(tool));
  }
});

test("with Enable Paseo tools off, or its setting unreadable, agents get no note to use tools they won't have", async () => {
  const off = (await sessionOpen({ tools: [] }, paseo({ injectIntoAgents: false }))) as PluginSessionOpenRequest;
  assert.equal(off.appendSystemPrompt, undefined);
  const broken = { config: { get: async () => Promise.reject(new Error("no config")) } };
  const unread = (await sessionOpen({ tools: [], appendSystemPrompt: ["earlier"] }, broken)) as PluginSessionOpenRequest;
  assert.deepEqual(unread.appendSystemPrompt, ["earlier"]);
  assert.equal(unread.tools.length, progressTools.length);
});

test("ZCode agents get the tools but no note, since ZCode refuses to open with one", async () => {
  const opened = (await sessionOpen({ provider: "zcode", tools: [], appendSystemPrompt: ["earlier"] })) as PluginSessionOpenRequest;
  assert.deepEqual(opened.appendSystemPrompt, ["earlier"]);
  assert.equal(opened.tools.length, progressTools.length);
});

test("helpers hidden from tabs and history-only opens get the tools but no note", async () => {
  for (const request of [{ background: true }, { purpose: "history" as const }]) {
    const opened = (await sessionOpen({ tools: [], ...request })) as PluginSessionOpenRequest;
    assert.equal(opened.appendSystemPrompt, undefined, JSON.stringify(request));
    assert.equal(opened.tools.length, progressTools.length);
  }
});
