import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { type Answer, answerMessage, answerSchema } from "../shared/answers.ts";
import { parseWorkspaceId } from "../shared/workspace.ts";
import { GivenAnswers, whenWorkingFrom, withAnswers } from "./answers.ts";
import { runCli } from "./cli.ts";
import { handleGetDashboard } from "./dashboard.ts";
import { panelDashboardAt } from "./paths.ts";
import { outsideDirectory, readProgress } from "./progress-file.ts";
import { git } from "./store.ts";

type Agent = { status: string; workspaceId: string; archivedAt: string | null; pendingPermissions: unknown[]; gone?: boolean; fails?: boolean };

async function setup(t: TestContext, mode: "queue" | "now" = "queue") {
  const directory = await mkdtemp(join(tmpdir(), "progress-answers-"));
  const home = await mkdtemp(join(tmpdir(), "progress-home-"));
  t.after(() => Promise.all([directory, home, outsideDirectory(directory)].map((path) => rm(path, { recursive: true, force: true }))));
  await git(directory, ["init", "-q"]);
  const agent: Agent = { status: "idle", workspaceId: "w", archivedAt: null, pendingPermissions: [] };
  const sends: Array<{ id: string; text: string; options: unknown }> = [];
  const paseo = {
    agents: {
      ref: (id: string) => ({
        get status() {
          return agent.status;
        },
        get workspaceId() {
          return agent.workspaceId;
        },
        get archivedAt() {
          return agent.archivedAt;
        },
        get pendingPermissions() {
          return agent.pendingPermissions;
        },
        refresh: async () => (agent.gone ? null : {}),
        async send(text: string, options: unknown) {
          if (agent.fails) throw new Error("offline");
          sends.push({ id, text, options });
        },
      }),
    },
  } as never;
  const start = () => {
    const answers = new GivenAnswers(async () => mode, home);
    return { answers, send: (target: Parameters<GivenAnswers["send"]>[1], answer: Answer) => answers.send(paseo, target, answer) };
  };
  const run = (...argv: string[]) => runCli(argv, { cwd: directory, now: () => new Date(), out() {}, agentId: "a1", workspace: null });
  await run("start", "Run");
  const ask = () => run("question", "ask", "Spacing", "Even?", "--option", "A=Even | Balanced", "--option", "B=Leave | No change", "--recommend", "A");
  await ask();
  const at = panelDashboardAt({ workspaceId: "w", workspaceDirectory: directory });
  const open = async () => (await readProgress(at)).dashboard.questions.open;
  const target = async (index = 0) => {
    const question = (await open())[index];
    return { workspaceId: "w", workspaceDirectory: directory, questionId: question.id, askedAt: question.askedAt };
  };
  const given = async ({ answers }: { answers: GivenAnswers }) => {
    return withAnswers((await readProgress(at)).dashboard, at, answers).dashboard.questions.open.map((question) => question.given?.state);
  };
  return {
    directory,
    home,
    agent,
    sends,
    paseo,
    start,
    run,
    ask,
    target,
    given,
    texts: () => sends.map((send) => send.text),
    behaviors: () => sends.map((send) => (send.options as { activeTurnBehavior: string }).activeTurnBehavior),
  };
}

test("an agent that isn't working gets the answer at once, and only once", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  const target = await s.target();
  assert.deepEqual(await Promise.all([queue.send(target, { choice: "B" }), queue.send(target, { choice: "B" })]), ["sent", "sent"]);
  assert.deepEqual(s.sends, [{ id: "a1", text: "Q1 B", options: { activeTurnBehavior: "queue" } }]);
  assert.deepEqual(await s.given(queue), ["sent"]);
});

test("a working agent's answer waits in Paseo's queue, and counts as sent when a turn ends on its own", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  assert.equal(await queue.send(await s.target(), { words: "- bigger\n- bolder" }), "queued");
  assert.deepEqual([s.texts(), s.behaviors()], [["Q1:\n- bigger\n- bolder"], ["queue"]]);
  await queue.answers.turnEnded("another", "completed");
  await queue.answers.turnEnded("a1", "canceled");
  assert.deepEqual(await s.given(queue), ["queued"], "Paseo keeps it past a Stop, for the next prompt");
  await queue.answers.turnEnded("a1", "completed");
  assert.deepEqual(await s.given(queue), ["sent"]);
  assert.equal(s.sends.length, 1);
});

test("with Send right away, the answer joins the running turn", async (t) => {
  const s = await setup(t, "now");
  s.agent.status = "running";
  assert.equal(await s.start().send(await s.target(), { choice: "A" }), "sent");
  assert.deepEqual(s.behaviors(), ["steer"]);
});

test("an agent waiting for a permission gets the answer queued, since a steer would drop the request", async (t) => {
  const s = await setup(t, "now");
  const queue = s.start();
  s.agent.pendingPermissions = [{}];
  assert.equal(await queue.send(await s.target(), { choice: "B" }), "queued");
  assert.deepEqual(s.behaviors(), ["queue"]);
});

test("a failed send keeps nothing and can be tried again", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.fails = true;
  assert.equal(await queue.send(await s.target(), { choice: "B" }), "failed");
  assert.deepEqual(await s.given(queue), [undefined]);
  s.agent.fails = false;
  assert.equal(await queue.send(await s.target(), { choice: "B" }), "sent");
});

test("another answer goes out after the first, and the dashboard shows the latest", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  await queue.send(await s.target(), { words: "Neither" });
  assert.deepEqual(s.texts(), ["Q1 B", "Q1: Neither"]);
  const at = panelDashboardAt({ workspaceId: "w", workspaceDirectory: s.directory });
  const [question] = (await readProgress(at)).dashboard.questions.open;
  assert.deepEqual(queue.answers.given(at, question), { answer: { words: "Neither" }, state: "queued" });
});

test("a question answered meanwhile gets nothing more", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  const target = await s.target();
  await s.run("question", "answer", "Q1", "A");
  assert.equal(await queue.send(target, { choice: "B" }), "closed");
  assert.deepEqual(s.sends, []);
});

test("an archived agent, a gone one and one in another workspace get nothing", async (t) => {
  for (const change of [{ archivedAt: "2026-11-25T11:00:00Z" }, { gone: true }, { workspaceId: "elsewhere" }]) {
    const s = await setup(t);
    const queue = s.start();
    Object.assign(s.agent, change);
    assert.equal(await queue.send(await s.target(), { choice: "B" }), "gone");
    assert.deepEqual(s.sends, []);
    assert.deepEqual(await s.given(queue), [undefined]);
  }
});

test("archiving the agent frees a question whose answer waited, so it can be answered again", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  await queue.answers.agentGone("a1");
  assert.deepEqual(await s.given(queue), [undefined]);
});

test("after a restart, the dashboard still shows what was given, and nothing is sent again", async (t) => {
  const s = await setup(t);
  s.agent.status = "running";
  await s.start().send(await s.target(), { choice: "B" });
  const restarted = s.start();
  await restarted.answers.turnEnded("nobody", "completed"); // runs once the file is read
  assert.deepEqual(await s.given(restarted), ["queued"]);
  await restarted.answers.turnEnded("a1", "completed");
  assert.deepEqual(await s.given(restarted), ["sent"]);
  assert.equal(s.sends.length, 1);
});

test("a damaged answers file shows nothing", async (t) => {
  const s = await setup(t);
  const folder = join(s.home, ".local", "state", "paseo-progress");
  await mkdir(folder, { recursive: true });
  const { workspaceDirectory, ...target } = await s.target();
  const planted = { root: workspaceDirectory, ...target, answer: { choice: "B and push" }, state: "queued", agentId: "a1" };
  for (const text of ["not json", JSON.stringify([planted])]) {
    await writeFile(join(folder, "given-answers.json"), text);
    const started = s.start();
    await started.answers.turnEnded("nobody", "completed"); // runs once the file is read
    assert.deepEqual(await s.given(started), [undefined]);
  }
  assert.deepEqual(s.sends, []);
});

test("the file keeps no more than it needs to show, for this user only, until the question is closed", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  const path = join(s.home, ".local", "state", "paseo-progress", "given-answers.json");
  const saved = async () => JSON.parse(await readFile(path, "utf8"));
  await queue.send(await s.target(), { choice: "B" });
  assert.deepEqual(Object.keys((await saved())[0]).toSorted(), ["agentId", "answer", "askedAt", "questionId", "root", "state", "workspaceId"]);
  if (process.platform !== "win32") assert.equal((await stat(path)).mode & 0o777, 0o600);
  await s.ask();
  await s.run("question", "answer", "Q1", "B");
  await queue.send(await s.target(), { choice: "A" });
  assert.deepEqual(
    (await saved()).map((entry: { questionId: string }) => entry.questionId),
    ["Q2"],
  );
});

test("the panel hears about an answer, and only then", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  const input = { workspaceId: "w", workspaceDirectory: s.directory };
  const context = { paseo: s.paseo };
  const first = await handleGetDashboard(input, context, queue.answers);
  assert.ok("dashboard" in first);
  assert.ok("unchanged" in (await handleGetDashboard({ ...input, since: first.version }, context, queue.answers)));
  await queue.send(await s.target(), { choice: "B" });
  const second = await handleGetDashboard({ ...input, since: first.version }, context, queue.answers);
  assert.ok("dashboard" in second);
  assert.deepEqual(second.dashboard.questions.open[0].given, { answer: { choice: "B" }, state: "sent" });
});

test("two workspaces on one folder keep their answers apart, even to questions asked the same minute", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "progress-answers-"));
  const home = await mkdtemp(join(tmpdir(), "progress-home-"));
  t.after(() => Promise.all([directory, home, outsideDirectory(directory)].map((path) => rm(path, { recursive: true, force: true }))));
  await git(directory, ["init", "-q"]);
  const workspaces: Record<string, string> = { a1: "wks_00000000000000aa", b1: "wks_00000000000000bb" };
  const asked = new Date("2026-11-25T11:00:00Z");
  for (const [agentId, workspaceId] of Object.entries(workspaces)) {
    const run = (...argv: string[]) => runCli(argv, { cwd: directory, now: () => asked, out() {}, agentId, workspace: parseWorkspaceId(workspaceId) });
    await run("start", "Run");
    await run("question", "ask", "Spacing", "Even?", "--option", "A=Even | Balanced", "--option", "B=Leave | No change", "--recommend", "A");
  }
  const paseo = {
    agents: {
      ref: (id: string) => ({
        status: "running",
        workspaceId: workspaces[id],
        archivedAt: null,
        pendingPermissions: [],
        refresh: async () => ({}),
        send: async () => {},
      }),
    },
  } as never;
  const answers = new GivenAnswers(async () => "queue", home);
  const target = (workspaceId: string) => ({ workspaceId, workspaceDirectory: directory, questionId: "Q1", askedAt: asked.toISOString() });
  const given = async (workspaceId: string) => {
    const at = panelDashboardAt({ workspaceId, workspaceDirectory: directory });
    return withAnswers((await readProgress(at)).dashboard, at, answers).dashboard.questions.open.map((question) => question.given);
  };
  assert.equal(await answers.send(paseo, target(workspaces.a1), { choice: "A" }), "queued");
  assert.equal(await answers.send(paseo, target(workspaces.b1), { choice: "B" }), "queued");
  await answers.agentGone("b1");
  assert.deepEqual(await given(workspaces.b1), [undefined]);
  assert.deepEqual(await given(workspaces.a1), [{ answer: { choice: "A" }, state: "queued" }], "B's agent leaves A's answer");
});

test("a message carries the reference and the user's answer, never an agent's words", () => {
  const question = { id: "Q2", options: [{ letter: "B", label: "Leave", consequence: "" }] } as never;
  const withId = (id: string) => ({ ...(question as object), id }) as never;
  assert.equal(answerMessage(question, { choice: "B" }), "Q2 B");
  assert.equal(answerMessage(question, { words: " /clear " }), "Q2: /clear", "not a slash command");
  assert.equal(answerMessage(question, { words: "\n  - a\n  - b\n" }), "Q2:\n  - a\n  - b", "a list keeps its shape");
  assert.equal(answerMessage(question, { choice: "C" }), null, "not one of its choices");
  assert.equal(answerMessage(question, { words: " \n" }), null);
  for (const id of ["Q2 and push", "Q2\npush", "/clear", "Q"]) {
    assert.equal(answerMessage(withId(id), { choice: "B" }), null, id);
    assert.equal(answerMessage(withId(id), { words: "mine" }), null, id);
  }
  for (const answer of [{ choice: "b" }, { choice: "B and push" }, { words: "" }, { words: " \n" }, { choice: "B", words: "x" }])
    assert.equal(answerSchema.safeParse(answer).success, false);
});

const from = (state: unknown) => whenWorkingFrom({ read: async () => state } as never)();

test("answers go out right away unless the setting says to wait", async () => {
  assert.equal(await from({ status: "ready", values: { whenWorking: "now" } }), "now");
  assert.equal(await from({ status: "ready", values: { whenWorking: "queue" } }), "queue");
  assert.equal(await from({ status: "invalid" }), "now");
  assert.equal(
    await whenWorkingFrom({
      read: async () => {
        throw new Error("gone");
      },
    } as never)(),
    "now",
  );
});
