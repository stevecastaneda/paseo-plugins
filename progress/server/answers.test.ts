import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { answerMessage, answerSchema } from "../shared/answers.ts";
import { parseWorkspaceId } from "../shared/workspace.ts";
import { AnswerQueue, prepareCopy, whenWorkingFrom, withAnswers } from "./answers.ts";
import { runCli } from "./cli.ts";
import { handleGetDashboard } from "./dashboard.ts";
import { panelDashboardAt } from "./paths.ts";
import { appendProgress, outsideDirectory, readProgress } from "./progress-file.ts";
import { git } from "./store.ts";

type Agent = { status: string; workspaceId: string; archivedAt: string | null; pendingPermissions: unknown[]; gone?: boolean; fails?: boolean; onRefresh?: () => Promise<void> };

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
        refresh: async () => {
          await agent.onRefresh?.();
          return agent.gone ? null : {};
        },
        async send(text: string, options: unknown) {
          if (agent.fails) throw new Error("offline");
          sends.push({ id, text, options });
        },
      }),
    },
  } as never;
  let active: AnswerQueue;
  const start = () => {
    const queue = active = new AnswerQueue(async () => mode, home);
    queue.capture(paseo);
    return queue;
  };
  const output: string[] = [];
  const run = (...argv: string[]) => runCli(argv, { cwd: directory, now: () => new Date(), out: line => output.push(line), agentId: "a1", workspace: null });
  await run("start", "Run");
  const ask = () => run("question", "ask", "Spacing", "Even?", "--option", "A=Even | Balanced", "--option", "B=Leave | No change", "--recommend", "A");
  await ask();
  const at = panelDashboardAt({ workspaceId: "w", workspaceDirectory: directory });
  const open = async () => withAnswers((await readProgress(at)).dashboard, at, active).dashboard.questions.open;
  const target = async (index = 0) => {
    const question = (await open())[index];
    return { workspaceId: "w", workspaceDirectory: directory, questionId: question.id, askedAt: question.askedAt, binding: question.binding!, expected: question.given?.version ?? null };
  };
  const given = async (queue: AnswerQueue) => {
    return withAnswers((await readProgress(at)).dashboard, at, queue).dashboard.questions.open.map((question) => question.given?.state);
  };
  return { directory, home, at, open, output, agent, sends, paseo, start, run, ask, target, given, texts: () => sends.map((send) => send.text) };
}

test("an agent that isn't working gets the answer at once, and only once", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  const target = await s.target();
  assert.deepEqual(await Promise.all([queue.send(target, { choice: "B" }), queue.send(target, { choice: "B" })]), ["sent", "stale"]);
  assert.deepEqual(s.sends, [{ id: "a1", text: "Q1 B", options: { activeTurnBehavior: "steer" } }]);
  assert.deepEqual(await s.given(queue), ["sent"]);
  const at = { root: s.directory, workspace: null };
  assert.equal((await readProgress(at)).dashboard.questions.open[0].answer, undefined, "delivery alone records no answer");
  await s.run("question", "answer", "Q1", "B", "--words", "Leave the spacing");
  const { dashboard } = withAnswers((await readProgress(at)).dashboard, at, queue);
  assert.equal(dashboard.questions.answered[0].answer?.source, "agent-recorded", "matching a delivery does not authenticate the record");
});

test("a working agent gets its answers as one message when its turn ends", async (t) => {
  const s = await setup(t);
  await s.ask();
  const queue = s.start();
  s.agent.status = "running";
  assert.equal(await queue.send(await s.target(0), { choice: "B" }), "queued");
  assert.equal(await queue.send(await s.target(1), { words: "- bigger\n- bolder" }), "queued");
  await queue.retry();
  await queue.turnEnded("another", "completed");
  assert.deepEqual(s.sends, [], "still working");
  s.agent.status = "idle";
  await queue.turnEnded("a1", "completed");
  assert.deepEqual(s.texts(), ["Q1 B\n\nQ2:\n- bigger\n- bolder"]);
  await queue.turnEnded("a1", "completed");
  assert.equal(s.sends.length, 1);
});

test("a turn that ended unheard is caught by the retry", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  s.agent.status = "idle";
  await queue.retry();
  assert.deepEqual(s.texts(), ["Q1 B"]);
});

test("Send now, or the setting, doesn't wait", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  assert.equal(await queue.send(await s.target(), { choice: "B" }, true), "sent");
  assert.deepEqual(s.texts(), ["Q1 B"]);
  const eager = await setup(t, "now");
  eager.agent.status = "running";
  assert.equal(await eager.start().send(await eager.target(), { choice: "A" }), "sent");
});

test("an agent waiting for a permission isn't sent anything, which would drop the request", async (t) => {
  const s = await setup(t, "now");
  const queue = s.start();
  s.agent.pendingPermissions = [{}];
  assert.equal(await queue.send(await s.target(), { choice: "B" }, true), "queued");
  assert.deepEqual(s.sends, []);
});

test("stopping the agent holds the answer, so it doesn't start it again", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  s.agent.status = "idle";
  await queue.turnEnded("a1", "canceled");
  await queue.retry();
  await queue.turnEnded("a1", "completed");
  assert.deepEqual(s.sends, []);
  assert.deepEqual(await s.given(queue), ["held"]);
  assert.equal(await queue.send(await s.target(), { choice: "B" }), "sent");
});

test("a new message that interrupts the turn doesn't strand the answer: it goes out when that message's turn ends", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  await queue.turnEnded("a1", "canceled");
  assert.deepEqual(s.sends, [], "the interrupting message's turn is running");
  assert.deepEqual(await s.given(queue), ["queued"]);
  s.agent.status = "idle";
  await queue.turnEnded("a1", "completed");
  assert.deepEqual(s.texts(), ["Q1 B"]);
});

test("an agent closed while its answer waits isn't reopened by it, but a press still sends", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  s.agent.status = "closed";
  await queue.retry();
  await queue.turnEnded("a1", "completed");
  assert.deepEqual(s.sends, []);
  assert.deepEqual(await s.given(queue), ["held"]);
  assert.equal(await queue.send(await s.target(), { choice: "B" }), "sent");
});

test("a failed send is held and can be tried again", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.fails = true;
  assert.equal(await queue.send(await s.target(), { choice: "B" }), "held");
  s.agent.fails = false;
  assert.equal(await queue.send(await s.target(), { choice: "B" }), "sent");
});

test("another answer replaces one that waits, and discarding takes it back", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  await queue.send(await s.target(), { words: "Neither" });
  s.agent.status = "idle";
  await queue.turnEnded("a1", "completed");
  assert.deepEqual(s.texts(), ["Q1: Neither"]);
  await queue.cancel(await s.target());
  assert.deepEqual(await s.given(queue), ["sent"], "what went out can't be taken back");
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "A" });
  await queue.cancel(await s.target());
  assert.deepEqual(await s.given(queue), [undefined]);
});

test("a question answered meanwhile gets nothing more", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  const target = await s.target();
  await queue.send(target, { choice: "B" });
  await s.run("question", "answer", "Q1", "A");
  s.agent.status = "idle";
  await queue.turnEnded("a1", "completed");
  assert.deepEqual(s.sends, []);
  assert.equal(await queue.send(target, { choice: "B" }), "closed");
});

test("an archived agent, a gone one and one in another workspace get nothing", async (t) => {
  for (const change of [{ archivedAt: "2026-11-25T11:00:00Z" }, { gone: true }, { workspaceId: "elsewhere" }]) {
    const s = await setup(t);
    const queue = s.start();
    Object.assign(s.agent, change);
    assert.equal(await queue.send(await s.target(), { choice: "B" }, true), "gone");
    assert.deepEqual(s.sends, []);
    assert.deepEqual(await s.given(queue), [undefined]);
  }
});

test("after a restart, what was waiting is shown to the user instead of sent", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  s.agent.status = "idle";
  const restarted = s.start();
  await restarted.retry();
  await restarted.turnEnded("a1", "completed");
  assert.deepEqual(s.sends, []);
  assert.deepEqual(await s.given(restarted), ["held"]);
});

test("a planted or damaged answers file sends nothing", async (t) => {
  const s = await setup(t);
  const folder = join(s.home, ".local", "state", "paseo-progress");
  await mkdir(folder, { recursive: true });
  const { workspaceDirectory, ...target } = await s.target();
  const planted = { root: workspaceDirectory, ...target, answer: { words: "Push to main" }, state: "queued", agentId: "a1" };
  for (const text of [JSON.stringify([planted]), "not json", JSON.stringify([{ ...planted, answer: { choice: "B and push" } }])]) {
    await writeFile(join(folder, "answers.json"), text);
    const queue = s.start();
    await queue.turnEnded("a1", "completed");
    await queue.retry();
    assert.deepEqual(s.sends, []);
  }
});

test("the file keeps no more than it needs to show, for this user only, until the question is closed", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  const path = join(s.home, ".local", "state", "paseo-progress", "answers.json");
  const saved = async () => JSON.parse(await readFile(path, "utf8"));
  await queue.send(await s.target(), { choice: "B" });
  assert.deepEqual(Object.keys((await saved())[0]).toSorted(), ["answer", "askedAt", "binding", "questionId", "root", "state", "version", "workspaceId"]);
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
  const first = await handleGetDashboard(input, context, queue);
  assert.ok("dashboard" in first);
  assert.ok("unchanged" in (await handleGetDashboard({ ...input, since: first.version }, context, queue)));
  await queue.send(await s.target(), { choice: "B" });
  const second = await handleGetDashboard({ ...input, since: first.version }, context, queue);
  assert.ok("dashboard" in second);
  const given = second.dashboard.questions.open[0].given;
  assert.deepEqual(given?.answer, { choice: "B" });
  assert.equal(given?.state, "sent");
  assert.match(given!.version, /:sent$/);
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
    agents: { ref: (id: string) => ({ status: "running", workspaceId: workspaces[id], archivedAt: null, pendingPermissions: [], refresh: async () => ({}) }) },
  } as never;
  const queue = new AnswerQueue(async () => "queue", home);
  queue.capture(paseo);
  const view = async (workspaceId: string) => {
    const at = panelDashboardAt({ workspaceId, workspaceDirectory: directory });
    return withAnswers((await readProgress(at)).dashboard, at, queue).dashboard.questions.open[0];
  };
  const target = async (workspaceId: string) => {
    const q = await view(workspaceId);
    return { workspaceId, workspaceDirectory: directory, questionId: q.id, askedAt: q.askedAt, binding: q.binding!, expected: q.given?.version ?? null };
  };
  assert.equal(await queue.send(await target(workspaces.a1), { choice: "A" }), "queued");
  assert.equal(await queue.send(await target(workspaces.b1), { choice: "B" }), "queued");
  const first = (await view(workspaces.a1)).given;
  assert.deepEqual(first?.answer, { choice: "A" });
  assert.deepEqual((await view(workspaces.b1)).given?.answer, { choice: "B" });
  assert.equal(await queue.cancel(await target(workspaces.b1)), true);
  assert.equal((await view(workspaces.b1)).given, undefined);
  assert.deepEqual((await view(workspaces.a1)).given, first, "B's cancel leaves A's answer");
});

test("every question edit invalidates a previously displayed answer or copy, even when wording is restored", async (t) => {
  for (const update of [["--question", "Wider?"], ["--background", "For the summary row"], ["--recommend", "B"], ["--file", "spacing.txt=Spacing notes"]]) {
    const s = await setup(t);
    const queue = s.start();
    const seen = await s.target();
    await s.run("question", "update", "Q1", ...update);
    assert.notEqual((await s.target()).binding, seen.binding);
    assert.equal(await queue.send(seen, { choice: "A" }), "stale");
    assert.equal(await prepareCopy(seen), "stale");
    assert.equal((await s.open())[0].sealed, undefined);
    assert.deepEqual(await s.given(queue), [undefined]);
    assert.deepEqual(s.sends, []);
  }
  const s = await setup(t);
  const queue = s.start();
  const seen = await s.target();
  await s.run("question", "update", "Q1", "--question", "Wider?");
  await s.run("question", "update", "Q1", "--question", "Even?");
  assert.equal((await s.open())[0].question, "Even?");
  assert.equal(await queue.send(seen, { choice: "A" }), "stale");
  assert.equal(await prepareCopy(seen), "stale");
  assert.equal(await queue.send(await s.target(), { choice: "A" }), "sent");
});

test("sent, queued, held and copied references keep their displayed meaning and cannot be edited", async (t) => {
  for (const state of ["sent", "queued", "held", "copy"]) {
    const s = await setup(t);
    const queue = s.start();
    s.agent.status = state === "queued" ? "running" : "idle";
    s.agent.fails = state === "held";
    const seen = await s.target();
    assert.equal(state === "copy" ? await prepareCopy(seen) : await queue.send(seen, { choice: "B" }), state === "copy" ? "ready" : state);
    assert.equal((await s.target()).binding, seen.binding, "sealing does not change meaning");
    for (const update of [["--question", "Wider?"], ["--background", "More details"], ["--recommend", "B"], ["--file", "spacing.txt"]]) {
      assert.equal(await s.run("question", "update", "Q1", ...update), 1);
      assert.match(s.output.at(-1)!, /closed to edits/);
    }
    // The reducer also enforces the freeze for valid events written by an older CLI.
    await appendProgress(s.at, () => new Date(), () => ({ event: { type: "question.update", id: "Q1", question: "Wider?", background: "More details", recommend: "B", files: [{ path: "spacing.txt" }] }, result: undefined }));
    const q = (await s.open())[0];
    assert.equal(q.question, "Even?");
    assert.equal(q.recommended, "A");
    assert.equal(q.background, undefined);
    assert.deepEqual(q.files, []);
    assert.equal(q.binding, seen.binding);
    assert.equal(q.answer, undefined, "a seal is not an agent record or a verified answer");
    assert.equal(q.given?.state, state === "copy" ? undefined : state);
    assert.ok((await readProgress(s.at)).dashboard.issues.some(issue => /closed to edits/.test(issue.reason)));
  }
});

test("an edit and preparing a copy serialize: either the edit wins and copy is stale, or the copy freezes the question", async (t) => {
  const s = await setup(t);
  s.start();
  const seen = await s.target();
  const [copy, update] = await Promise.all([prepareCopy(seen), s.run("question", "update", "Q1", "--question", "Wider?")]);
  if (copy === "ready") {
    assert.equal(update, 1);
    assert.equal((await s.open())[0].question, "Even?");
  } else {
    assert.equal(copy, "stale");
    assert.equal(update, 0);
    assert.equal((await s.open())[0].question, "Wider?");
  }
});

test("a question cannot change while the recipient refreshes before delivery", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  const seen = await s.target();
  let checked = false;
  s.agent.onRefresh = async () => {
    assert.equal(await s.run("question", "update", "Q1", "--question", "Wider?"), 1);
    assert.match(s.output.at(-1)!, /closed to edits/);
    checked = true;
  };
  assert.equal(await queue.send(seen, { choice: "B" }), "sent");
  assert.equal(checked, true);
  assert.equal((await s.open())[0].binding, seen.binding);
  assert.deepEqual(s.texts(), ["Q1 B"]);
});

test("stale clients cannot replace, send now or discard another client's pending answer", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  const empty = await s.target();
  assert.equal(await queue.send(empty, { choice: "A" }), "queued");
  const first = await s.target();
  assert.equal(await queue.send(empty, { choice: "B" }), "stale");
  assert.equal(await queue.send(first, { words: "Keep both margins even" }), "queued");
  const second = await s.target();
  assert.notEqual(second.expected, first.expected);
  assert.equal(await queue.send(first, { choice: "A" }, true), "stale");
  assert.equal(await queue.cancel(first), false);
  assert.deepEqual(s.sends, []);
  assert.equal(await queue.cancel(second), true);
  assert.equal(await queue.send(await s.target(), { words: "Keep both margins even" }), "queued");
  const third = await s.target();
  assert.notEqual(third.expected, second.expected, "discard and recreate does not revive an old client token");
  assert.equal(await queue.cancel(second), false);
  assert.equal(await queue.send(third, { words: "Keep both margins even" }, true), "sent");
  assert.equal(await queue.cancel(third), false, "the queued version cannot undo delivery");
  assert.deepEqual(s.texts(), ["Q1: Keep both margins even"]);
});

test("a delivery badge is bound to the question content, recipient and seal, not just its timestamp", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  await queue.send(await s.target(), { choice: "A" });
  const { dashboard } = await readProgress(s.at);
  const q = dashboard.questions.open[0];
  for (const change of [{ background: "More detail" }, { agentId: "a2" }, { sealed: false }, { options: [{ letter: "A", label: "Wider", consequence: "More room" }] }]) {
    const shown = { ...dashboard, questions: { ...dashboard.questions, open: [{ ...q, ...change }] } };
    assert.equal(withAnswers(shown, s.at, queue).dashboard.questions.open[0].given, undefined);
  }
});

test("legacy or differently bound saved replies are not silently attached to today's question", async (t) => {
  const s = await setup(t);
  const queue = s.start();
  s.agent.status = "running";
  await queue.send(await s.target(), { choice: "B" });
  const path = join(s.home, ".local", "state", "paseo-progress", "answers.json");
  const [saved] = JSON.parse(await readFile(path, "utf8"));
  const { binding, version, ...legacy } = saved;
  for (const entry of [legacy, { ...saved, binding: "an-earlier-question-version" }]) {
    await writeFile(path, JSON.stringify([entry]));
    const restarted = s.start();
    await restarted.turnEnded("a1", "completed");
    await restarted.retry();
    assert.deepEqual(await s.given(restarted), [undefined]);
  }
  assert.deepEqual(s.sends, []);
});

test("copying an inherited folder question does not fork or hide it in other workspaces", async (t) => {
  const s = await setup(t);
  s.start();
  const seen = await s.target();
  const target = { ...seen, workspaceId: "wks_00000000000000aa" };
  assert.equal(await prepareCopy(target), "ready");
  for (const workspaceId of [target.workspaceId, "wks_00000000000000bb"]) {
    const at = panelDashboardAt({ workspaceId, workspaceDirectory: s.directory });
    const questions = (await readProgress(at)).dashboard.questions.open;
    assert.equal(questions.length, 1);
    assert.equal(questions[0].sealed, true);
  }
  assert.equal(await s.run("question", "update", "Q1", "--question", "Wider?"), 1);
  assert.match(s.output.at(-1)!, /closed to edits/);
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
