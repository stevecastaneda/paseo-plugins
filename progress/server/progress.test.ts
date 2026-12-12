// End to end: run the agent's commands in a throwaway worktree, then read the
// dashboard the panel would get.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { appendFile, lstat, mkdir, mkdtemp, open as openFile, readdir, readFile, realpath, rm, symlink, truncate, utimes, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { runCli } from "./cli.ts";
import { handleGetAttention, handleGetDashboard, handleListFolders, handleSetHistoryFolder } from "./dashboard.ts";
import { outsideDirectory, readProgress } from "./progress-file.ts";
import { panelDashboardAt } from "./paths.ts";
import { formatMinutes, formatTimeOfDay, formatWorkDone } from "../shared/format.ts";
import {
  anyAgentRunning,
  finishedToFold,
  headlineText,
  livenessOf,
  segmentMoves,
  statusLineState,
  ticketLiveness,
  type Ticket,
  workingAgentIds,
} from "../shared/dashboard.ts";
import { defaultLauncherPath, installLauncher, launcherStatus, paseoCommands } from "./launcher.ts";
import { defaultSkillPaths, retiredSkillPaths, retireSkill, skillDocument, skillSource, skillStatus, syncSkill } from "./skill.ts";
import {
  canOpenFiles,
  deviceName,
  DOWNLOAD_LIMIT_BYTES,
  hostOpener,
  MAX_FOLDER_ENTRIES,
  MAX_PREVIEW_BYTES,
  MAX_PREVIEW_TEXT_BYTES,
  openCommand,
  openDeliverable,
  PIECE_BYTES,
  PIECED_LIMIT_BYTES,
  previewDeliverable,
  readDeliverablePiece,
} from "./open.ts";
import {
  attachmentIcon,
  canPreview,
  deliverableAttachment,
  isPage,
  opensInTab,
  findAttachment,
  folderAttachments,
  imageMimeType,
  isFolder,
  opensOnHost,
} from "../shared/attachments.ts";
import { runFileName } from "./store.ts";
import { mirrorQuestionMode, questionModePath, readQuestionMode, writeQuestionMode } from "./question-mode.ts";
import type { QuestionMode } from "../shared/question-modes.ts";
import { ticketStory } from "../shared/ticket-story.ts";
import { parseBlocks } from "../shared/blocks.ts";

// Real repos in these tests; the user's own git config stays out of them.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";
// Working files live under the home folder, so each test run gets its own.
const HOME = await realpath(await mkdtemp(join(tmpdir(), "progress-home-")));
process.env.HOME = HOME;
test.after(() => rm(HOME, { recursive: true, force: true }));
// Scripts these tests run read the folder's dashboard, not the workspace of the agent running the tests.
delete process.env.PASEO_WORKSPACE_ID;
const git = async (cwd: string, ...args: string[]) =>
  (await promisify(execFile)("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd })).stdout;

const WORK_AROUND_LINE = `Question mode: Work around, set by the user in Paseo's Settings. For each question, do what "question ask" prints.`;
const HOLD_RULE =
  "Build no option before the answer, not even your recommendation. Work on everything the question doesn't affect. If nothing else is left, end your turn, tell the user in chat which questions you're waiting on, and leave the run open.";
const STOP_RULE =
  "Ask any other questions you already have, then stop all work and resume only after an answer. End your turn now, tell the user in chat which questions you're waiting on, and leave the run open.";

const T0 = Date.parse("2026-09-27T19:59:00.000Z");
const minutes = (count: number) => new Date(T0 + count * 60_000);

async function worktree(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "progress-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await git(directory, "init", "-q");
  const store = outsideDirectory(directory);
  let clock = 0;
  const output: string[] = [];
  return {
    directory,
    // Where the working files are, outside the repo.
    store,
    dashboardAt: { root: directory, workspace: null },
    output,
    at(minute: number) {
      clock = minute;
    },
    run(...argv: string[]) {
      return this.runAs(undefined, ...argv);
    },
    // Run as the Paseo agent with this id.
    async runAs(agentId: string | undefined, ...argv: string[]) {
      output.length = 0;
      const code = await runCli(argv, { workspace: null, cwd: directory, now: () => minutes(clock), out: (line) => output.push(line), agentId });
      return { code, text: output.join("\n") };
    },
    // Read at the current clock, or at a given minute.
    dashboard: (minute = clock) => readProgress({ root: directory, workspace: null }, minutes(minute)),
  };
}

test("a line cut short by a killed command doesn't swallow the next event", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await appendFile(join(w.store, "progress.jsonl"), '{"v":1,"ts":"2026-01-01T00:00:00.000Z","type":"activity.ad');
  assert.equal((await w.run("activity", "add", "After the crash")).code, 0);
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.activity.map((entry) => entry.text),
    ["After the crash"],
  );
  assert.equal(dashboard.issues.length, 1, "only the cut line is skipped");
});

test("bad values get a usage message, not a schema dump", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await w.run("ticket", "add", "Ticket 01", "--estimate", "30");
  const result = await w.run("ticket", "update", "T01", "--title", "");
  assert.equal(result.code, 1);
  assert.match(result.text, /Usage: paseo-progress ticket update/);
});

test("a ticket can't wait for one that already waits for it", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await w.run("ticket", "add", "Ticket 01", "--estimate", "30");
  await w.run("ticket", "add", "Ticket 02", "--estimate", "30", "--waits-for", "T01");
  await w.run("ticket", "add", "Ticket 03", "--estimate", "30", "--waits-for", "T02");
  const result = await w.run("ticket", "update", "T01", "--waits-for", "T03");
  assert.equal(result.code, 1);
  assert.match(result.text, /neither could start/);
});

test("a name starting with two dots is inside the worktree", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await mkdir(join(w.directory, "..notes"));
  await writeFile(join(w.directory, "..notes", "a.md"), "# A");
  await w.run("deliverable", "add", "Notes", "..notes/a.md");
  const { dashboard } = await w.dashboard();
  assert.equal(dashboard.deliverables[0].path, "..notes/a.md");
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D1"), { kind: "markdown", markdown: "# A", bytes: 3, truncated: false });
});

test("finish closes the run only once everything is settled, and keeps it on the dashboard", async (t) => {
  const w = await worktree(t);
  assert.equal((await w.run("finish", "Nothing yet")).code, 1, "no run to finish");
  await w.run("start", "Export");
  await w.run("ticket", "add", "Ticket 01", "--estimate", "30");
  await w.run("question", "ask", "Format", "CSV or JSON?", "--recommend", "CSV");
  await w.run("stuck", "set", "Staging is down");
  const refused = await w.run("finish", "Shipped");
  assert.equal(refused.code, 1);
  assert.match(refused.text, /Can't finish yet\. Still open: open questions Q1 .*; tickets not done or skipped: T01; flagged blockers S1/);

  await w.run("question", "answer", "Q1", "CSV");
  await w.run("ticket", "update", "T01", "--status", "done");
  await w.run("stuck", "clear", "S1");
  await w.run("ticker", "set", "Wrapping up");
  assert.deepEqual(await w.run("finish", "Shipped the CSV export"), { code: 0, text: "Finished run: Export" });

  w.at(120);
  const { dashboard } = await w.dashboard();
  assert.equal(dashboard.run?.title, "Export", "the finished run stays on the dashboard");
  assert.equal(dashboard.run?.finished?.outcome, "Shipped the CSV export");
  assert.equal(dashboard.ticker, null);
  assert.equal(dashboard.stale, false);
  assert.match((await w.run("show")).text, /Finished .*: Shipped the CSV export\nThis run is closed/);

  const after = await w.run("ticket", "add", "Ticket 02", "--estimate", "10");
  assert.equal(after.code, 1);
  assert.match(after.text, /The run "Export" is finished\. Start new work with: paseo-progress start/);
  assert.equal((await w.run("start", "Next job")).code, 0);
  assert.equal((await w.dashboard()).dashboard.run?.finished, undefined, "a new run starts open");
});

test("a ticket's story: its stages with durations, and what belongs to it exactly or by time", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Export");
  await w.run("ticket", "add", "Ticket 01: CSV", "--estimate", "30");
  await w.run("ticket", "add", "Ticket 02: JSON", "--estimate", "30");
  await w.run("activity", "add", "Run-wide kickoff");
  w.at(10);
  await w.run("ticket", "update", "T01", "--status", "working", "--stage", "Build");
  w.at(15);
  await w.run("activity", "add", "Untagged, while T01 worked");
  assert.match((await w.run("activity", "add", "Tagged to T01", "--ticket", "t01")).text, /^Logged A3 on T01: /);
  await w.run("question", "ask", "Delimiter", "Comma or tab?", "--recommend", "Comma", "--ticket", "T01");
  await w.run("deliverable", "add", "Sample", "https://example.com/sample.csv", "--ticket", "T01");
  assert.equal((await w.run("activity", "add", "Bad tag", "--ticket", "T09")).code, 1, "an unknown ticket is refused");
  w.at(25);
  await w.run("ticket", "update", "T01", "--stage", "Review", "--note", "Build went fast");
  w.at(40);
  await w.run("ticket", "update", "T01", "--status", "done");
  await w.run("ticket", "update", "T02", "--status", "working");
  await w.run("activity", "add", "Tagged to T01 later", "--ticket", "T01");
  await w.run("activity", "add", "Untagged, while T02 worked");

  const { dashboard } = await w.dashboard(50);
  const t01 = dashboard.tickets.find((ticket) => ticket.id === "T01")!;
  const story = ticketStory(
    t01,
    {
      deliverables: dashboard.deliverables,
      questions: [...dashboard.questions.open, ...dashboard.questions.answered],
      activity: dashboard.activity.toReversed(),
    },
    minutes(50).getTime(),
  );
  assert.deepEqual(
    story.timeline.map((step) => [step.label, step.minutes === null ? null : Math.round(step.minutes)]),
    [
      [{ kind: "added" }, 10],
      [{ kind: "stage", stage: "Build" }, 15],
      [{ kind: "stage", stage: "Review" }, 15],
      [{ kind: "status", status: "done" }, null],
    ],
  );
  assert.deepEqual(story.timeline[2].notes, ["Build went fast"]);
  assert.equal(Math.round(story.workedMin), 30);
  assert.deepEqual(
    story.activity.map((entry) => [entry.text, entry.link]),
    [
      ["Untagged, while T01 worked", "by-time"],
      ["Tagged to T01", "tagged"],
      ["Tagged to T01 later", "tagged"],
    ],
  );
  assert.deepEqual(
    story.questions.map((question) => [question.id, question.link]),
    [["Q1", "tagged"]],
  );
  assert.deepEqual(
    story.deliverables.map((deliverable) => deliverable.id),
    ["D1"],
  );

  const t02 = dashboard.tickets.find((ticket) => ticket.id === "T02")!;
  const current = ticketStory(t02, { deliverables: [], questions: [], activity: dashboard.activity.toReversed() }, minutes(50).getTime());
  assert.deepEqual(
    current.timeline.map((step) => [step.label, Math.round(step.minutes!)]),
    [
      [{ kind: "added" }, 40],
      [{ kind: "status", status: "working" }, 10],
    ],
    "the step still going runs to now",
  );
  assert.deepEqual(
    current.activity.map((entry) => entry.text),
    ["Untagged, while T02 worked"],
    "tags to another ticket never match by time",
  );
});

test("a ticket waiting for another is not stuck, even if marked blocked, until that one is done", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Release");
  await w.run("ticket", "add", "Ticket 01: Build", "--estimate", "30");
  assert.match((await w.run("ticket", "add", "Ship", "--estimate", "10", "--waits-for", "t01")).text, /waits for T01$/);
  await w.run("ticket", "add", "Docs", "--estimate", "10");
  assert.equal((await w.run("ticket", "update", "T02", "--waits-for", "T02")).code, 1, "can't wait for itself");
  assert.equal((await w.run("ticket", "update", "T03", "--waits-for", "T09")).code, 1, "must name a ticket in the run");
  await w.run("ticket", "update", "T02", "--status", "blocked", "--note", "Waits on Ticket 01");
  await w.run("ticket", "update", "T03", "--status", "blocked", "--note", "Staging is down");

  let { dashboard } = await w.dashboard();
  assert.deepEqual(dashboard.tickets.find((ticket) => ticket.id === "T02")?.waitingFor, { id: "T01", title: "Ticket 01: Build" });
  assert.deepEqual(
    dashboard.stuck.map((item) => item.key),
    ["blocked:T03"],
    "only the outside blocker is stuck",
  );
  assert.equal(dashboard.progress.segments.find((segment) => segment.id === "T02")?.waiting, true);
  assert.match((await w.run("show")).text, /T02 {2}Waiting for T01/);

  await w.run("ticket", "update", "T01", "--status", "done");
  ({ dashboard } = await w.dashboard());
  assert.equal(dashboard.tickets.find((ticket) => ticket.id === "T02")?.waitingFor, undefined, "done unblocks the wait");
  assert.deepEqual(
    dashboard.stuck.map((item) => item.key),
    ["blocked:T02", "blocked:T03"],
    "still marked blocked after it: now that's stuck",
  );
  await w.run("ticket", "update", "T02", "--waits-for", "");
  assert.equal((await w.dashboard()).dashboard.tickets.find((ticket) => ticket.id === "T02")?.waitsFor, undefined, "an empty value clears it");
});

test("a worktree without a progress file reads as not configured", async (t) => {
  const w = await worktree(t);
  const result = await w.dashboard();
  assert.equal(result.configured, false);
  assert.deepEqual(result.dashboard.tickets, []);
});

test("tickets added and updated by the agent show up with ids, statuses, and the headline", async (t) => {
  const w = await worktree(t);
  assert.deepEqual(await w.run("start", "Loan Options", "--subtitle", "Frozen links"), { code: 0, text: `Started run: Loan Options\n${WORK_AROUND_LINE}` });
  assert.equal((await w.run("ticket", "add", "Ticket 01: Saved table", "--estimate", "120")).text, "Added T01: Ticket 01: Saved table (2h)");
  await w.run("ticket", "add", "Ticket 02: Copy Link", "--estimate", "150");
  await w.run("ticket", "add", "Ticket 03: Frozen links", "--estimate", "120");
  await w.run("ticket", "add", "Ticket 04: Time zones", "--estimate", "75");
  w.at(30);
  await w.run("ticket", "update", "t01", "--status", "done");
  await w.run("ticket", "update", "T02", "--status", "done");
  assert.equal((await w.run("ticket", "update", "T03", "--status", "working", "--note", "Fixes after review")).code, 0);

  const { configured, dashboard } = await w.dashboard();
  assert.equal(configured, true);
  assert.deepEqual(dashboard.run, { title: "Loan Options", subtitle: "Frozen links", itemLabel: "Ticket", startedAt: minutes(0).toISOString() });
  assert.equal(headlineText(dashboard), "2 of 4 tickets done");
  assert.equal(dashboard.updatedAt, minutes(30).toISOString());
  assert.deepEqual(
    dashboard.tickets.map(({ id, status, estimateMin }) => [id, status, estimateMin]),
    [
      ["T01", "done", 120],
      ["T02", "done", 150],
      ["T03", "working", 120],
      ["T04", "not_started", 75],
    ],
  );
  assert.equal(dashboard.tickets[2].note, "Fixes after review");
  assert.deepEqual(dashboard.issues, []);
});

function ticketsWith(...statuses: Ticket["status"][]) {
  return statuses.map((status, index) => ({ id: `T0${index + 1}`, title: "", estimateMin: 10, status, statusSince: "", history: [], agentIds: [] }));
}

function folded(...statuses: Ticket["status"][]) {
  return finishedToFold(ticketsWith(...statuses)).map((ticket) => ticket.id);
}

test("the panel folds every finished ticket, and only two or more", () => {
  assert.deepEqual(
    folded("done", "skipped", "done", "working", "done", "not_started"),
    ["T01", "T02", "T03", "T05"],
    "the done ticket after the working one folds too",
  );
  assert.deepEqual(folded("not_started", "done", "done"), ["T02", "T03"]);
  assert.deepEqual(folded("done", "working", "not_started"), [], "one finished ticket isn't worth a fold row");
  assert.deepEqual(folded("done", "skipped", "done"), [], "once everything is finished, the whole list shows");
  assert.deepEqual(folded(), []);
});

test("working items move only while an agent is running, hold still when it stops, and warn once the run goes stale", () => {
  assert.equal(livenessOf({ stale: true }, true), "running", "a running agent beats a stale dashboard");
  assert.equal(livenessOf({ stale: false }, true), "running");
  assert.equal(livenessOf({ stale: false }, false), "paused", "idle with a fresh update holds still");
  assert.equal(livenessOf({ stale: true }, false), "stalled");
});

test("a working ticket moves while an agent that wrote to it runs, even in another workspace, and goes by the workspace otherwise", () => {
  for (const workspace of ["running", "paused", "stalled"] as const) {
    assert.equal(ticketLiveness(workspace, true), "running", `a running agent of its own beats a ${workspace} workspace`);
    assert.equal(ticketLiveness(workspace, false), workspace, "an idle or unknown agent leaves the workspace's rule");
  }
});

test("the run counts every agent on its working tickets only, each once, and none on a ticket still waiting", () => {
  const tickets: Pick<Ticket, "status" | "agentIds" | "waitingFor">[] = [
    { status: "working", agentIds: ["helper-6"], waitingFor: { id: "T09", title: "Schema" } },
    { status: "working" },
    { status: "working", agentIds: ["lead", "helper-1"] },
    { status: "working", agentIds: ["helper-1"] },
    { status: "working", agentIds: ["helper-2"] },
    { status: "working", agentIds: [] },
    { status: "done", agentIds: ["helper-3"] },
    { status: "blocked", agentIds: ["helper-4"] },
    { status: "not_started", agentIds: ["helper-5"] },
  ];
  assert.deepEqual(workingAgentIds(tickets), ["lead", "helper-1", "helper-2"]);
  assert.deepEqual(workingAgentIds([]), []);
  assert.equal(anyAgentRunning(["lead", "helper-1"], new Set(["helper-1"])), true);
  assert.equal(anyAgentRunning(["lead"], new Set(["helper-1"])), false);
  assert.equal(anyAgentRunning(undefined, new Set(["helper-1"])), false, "a ticket from a host before 1.22.4 has no agents");
});

test("a bar segment shimmers only like its row spins: working, not waiting, while running", () => {
  assert.equal(segmentMoves({ status: "working" }, "running"), true);
  assert.equal(segmentMoves({ status: "working", waiting: true }, "running"), false, "a waiting ticket holds still even while its agent runs");
  assert.equal(segmentMoves({ status: "working" }, "paused"), false);
  assert.equal(segmentMoves({ status: "not_started" }, "running"), false);
});

test("the status line shows the liveness until every ticket is done, and a check after", () => {
  const finished = { title: "Run", itemLabel: "ticket", startedAt: "", finished: { at: "", outcome: "Shipped" } };
  const open = { title: "Run", itemLabel: "ticket", startedAt: "" };
  for (const state of ["running", "paused", "stalled"] as const) {
    assert.equal(statusLineState({ run: finished, tickets: ticketsWith("done", "working") }, state), "finished", `finished beats ${state}`);
    assert.equal(statusLineState({ run: finished, tickets: ticketsWith("done", "skipped") }, state), "finished", `finished beats settled and ${state}`);
    assert.equal(statusLineState({ run: open, tickets: ticketsWith("done", "skipped") }, state), "settled", `settled beats ${state}`);
    assert.equal(statusLineState({ run: open, tickets: ticketsWith("done", "working") }, state), state);
  }
  assert.equal(statusLineState({ run: open, tickets: [] }, "paused"), "paused", "no tickets yet is not settled");
});

test("removed tickets leave the dashboard and their ids are never reused", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await w.run("ticket", "add", "One", "--estimate", "10");
  await w.run("ticket", "add", "Two", "--estimate", "10");
  assert.equal((await w.run("ticket", "remove", "T02")).text, "Removed T02: Two");
  assert.match((await w.run("ticket", "add", "Three", "--estimate", "10")).text, /^Added T03/);
  await w.run("ticket", "update", "T03", "--status", "skipped");
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.tickets.map((ticket) => ticket.id),
    ["T01", "T03"],
  );
  assert.equal(headlineText(dashboard), "0 of 1 ticket done", "skipped tickets are not counted");
});

test("bad input fails with a clear message and writes nothing", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await w.run("ticket", "add", "One", "--estimate", "10");
  const before = await readFile(join(w.store, "progress.jsonl"), "utf8");
  const cases: Array<[string[], RegExp]> = [
    [["ticket", "add", "--estimate", "10"], /Missing ticket title/],
    [["ticket", "add", "Two"], /Missing --estimate/],
    [["ticket", "add", "Two", "--estimate", "ninety"], /whole number of minutes/],
    [["ticket", "update", "T01", "--status", "finished"], /--status must be one of: not_started, working, blocked, done, skipped/],
    [["ticket", "update", "T09", "--status", "done"], /No ticket T09 in this run\. Tickets: T01/],
    [["ticket", "update", "T01"], /Nothing to change/],
    [["ticket", "add", "Two", "--estimate", "10", "--colour", "red"], /Unknown option '--colour'/],
    [["tickets", "add"], /Unknown command: tickets add/],
  ];
  for (const [argv, message] of cases) {
    const result = await w.run(...argv);
    assert.equal(result.code, 1, argv.join(" "));
    assert.match(result.text, message);
  }
  assert.equal(await readFile(join(w.store, "progress.jsonl"), "utf8"), before);
});

test("commands find the worktree root from a subdirectory", async (t) => {
  const w = await worktree(t);
  const nested = join(w.directory, "packages", "app");
  await mkdir(nested, { recursive: true });
  assert.equal(await runCli(["start", "From below"], { workspace: null, cwd: nested, out: () => {} }), 0);
  assert.equal((await w.dashboard()).dashboard.run?.title, "From below");
});

async function checkout(parent: string, ...folders: string[]) {
  const directory = join(parent, ...folders);
  await mkdir(join(directory, "shots"), { recursive: true });
  await git(directory, "init", "-q");
  await writeFile(join(directory, "shots", "after.png"), "");
  return directory;
}

// Claude Code refuses an isolated subagent's command that changes to the
// agent's workspace and then runs git, so the subagent records from where it is.
test("a subagent in its own checkout records on its agent's dashboard", async (t) => {
  const w = await worktree(t);
  const main = await worktree(t);
  const output: string[] = [];
  const runIn = (cwd: string, agentCwd: string | undefined, ...argv: string[]) =>
    runCli(argv, { workspace: null, cwd, agentCwd, now: () => minutes(0), out: (line) => output.push(line) });
  const inWorkspace = await checkout(w.directory, ".claude", "worktrees", "agent-1");
  const inMainCheckout = await checkout(main.directory, ".claude", "worktrees", "agent-2");
  const vendored = await checkout(w.directory, "vendor", "library");
  await w.run("start", "Run");
  await w.run("ticket", "add", "Ticket 01: Button", "--estimate", "30");

  assert.equal(await runIn(inWorkspace, w.directory, "ticket", "update", "T01", "--stage", "Build"), 0, output.join("\n"));
  assert.equal(await runIn(inWorkspace, w.directory, "deliverable", "add", "After", "shots/after.png"), 0, output.join("\n"));
  assert.equal(await runIn(inMainCheckout, w.directory, "ticker", "set", "Reviewing"), 0, output.join("\n"));
  const { dashboard } = await w.dashboard();
  assert.equal(dashboard.tickets[0].stage, "Build");
  assert.equal(
    dashboard.deliverables[0].path,
    join(".claude", "worktrees", "agent-1", "shots", "after.png"),
    "a path from the checkout opens from the workspace",
  );
  assert.equal(dashboard.ticker?.text, "Reviewing");
  output.length = 0;
  await runIn(inMainCheckout, w.directory, "show");
  assert.equal(output.join("\n").split("\n")[0], `Worktree: ${w.directory}`);

  assert.equal(await runIn(vendored, w.directory, "start", "Another repo"), 0, "a checkout that isn't a subagent's keeps its own dashboard");
  assert.equal(await runIn(inMainCheckout, undefined, "start", "Outside Paseo"), 0, "so does a subagent's checkout outside Paseo");
  assert.equal((await readProgress({ root: vendored, workspace: null }, minutes(0))).dashboard.run?.title, "Another repo");
  assert.equal((await readProgress({ root: inMainCheckout, workspace: null }, minutes(0))).dashboard.run?.title, "Outside Paseo");
  assert.equal((await w.dashboard()).dashboard.run?.title, "Run");
});

test("a ticket can start in a stage, and an empty ticker hides it", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  const added = await w.run("ticket", "add", "Step 01: Reproduce it", "--estimate", "20", "--status", "working", "--stage", "Verify");
  assert.equal(added.text, "Added T01: Step 01: Reproduce it (20m), stage Verify");
  const [ticket] = (await w.dashboard()).dashboard.tickets;
  assert.deepEqual(
    { stage: ticket.stage, stageSince: ticket.stageSince, history: ticket.history },
    { stage: "Verify", stageSince: minutes(0).toISOString(), history: [{ at: minutes(0).toISOString(), status: "working", stage: "Verify" }] },
  );
  await w.run("ticker", "set", "Reproducing");
  assert.equal((await w.run("ticker", "set", "")).text, "Ticker cleared");
  assert.equal((await w.dashboard()).dashboard.ticker, null);
  assert.match((await w.run("ticker", "set")).text, /^Missing ticker text\./);
});

// A Paseo project registered at a subfolder of the repo: the workspace
// directory is <worktree>/apps/client, but the agent writes at the root.
test("a workspace below the worktree root reads the root's progress and attachments", async (t) => {
  const w = await worktree(t);
  const workspace = join(w.directory, "apps", "client");
  await mkdir(join(w.directory, "reports"), { recursive: true });
  await mkdir(workspace, { recursive: true });
  await writeFile(join(w.directory, "reports", "review.md"), "# A");
  const run = (...argv: string[]) => runCli(argv, { workspace: null, cwd: workspace, now: () => minutes(0), out: () => {} });
  assert.equal(await run("start", "From the app"), 0);
  assert.equal(await run("deliverable", "add", "Review", "../../reports/review.md"), 0);
  assert.equal(await run("question", "ask", "Pick", "Which?", "--option", "A=One", "--option", "B=Two", "--recommend", "A"), 0);
  const context = { paseo: {} as PluginHandlerContext["paseo"] };
  const input = { workspaceId: "ws-1", workspaceDirectory: workspace };

  const result = await handleGetDashboard(input, context);
  assert.ok("dashboard" in result);
  assert.equal(result.dashboard.run?.title, "From the app");
  assert.equal(result.root, w.directory, "the panel resolves stored paths against the worktree root");
  assert.equal((await handleGetAttention(input, context)).questions, 1);
  assert.deepEqual(await previewDeliverable(panelDashboardAt(input), "D1"), { kind: "markdown", markdown: "# A", bytes: 3, truncated: false });
});

test("the handler reads the requested workspace directory without calling Paseo", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  const paseo = new Proxy({} as PluginHandlerContext["paseo"], {
    get() {
      throw new Error("must not call paseo");
    },
  });
  const result = await handleGetDashboard({ workspaceId: "ws-1", workspaceDirectory: w.directory }, { paseo });
  assert.ok("dashboard" in result);
  assert.equal(result.dashboard.run?.title, "Run");
});

test("a poll with the current version gets a short unchanged reply until the file changes", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  const context = { paseo: {} as PluginHandlerContext["paseo"] };
  const input = { workspaceId: "ws-1", workspaceDirectory: w.directory };
  const first = await handleGetDashboard(input, context);
  assert.ok("dashboard" in first);
  assert.deepEqual(await handleGetDashboard({ ...input, since: first.version }, context), { unchanged: true, version: first.version });
  await w.run("ticket", "add", "Ticket 01: Next", "--estimate", "10");
  const second = await handleGetDashboard({ ...input, since: first.version }, context);
  assert.ok("dashboard" in second, "a change to the file sends the new dashboard");
  assert.equal(second.dashboard.tickets.length, 1);
  assert.notEqual(second.version, first.version);
});

test("the pill check returns only counts, run state and the working tickets' agents", async (t) => {
  const w = await worktree(t);
  const context = { paseo: {} as PluginHandlerContext["paseo"] };
  const input = { workspaceId: "ws-1", workspaceDirectory: w.directory };
  assert.deepEqual(await handleGetAttention(input, context), { configured: false, questions: 0, stuck: 0, run: "closed", agents: [] });
  await w.run("start", "Run");
  await w.run("question", "ask", "Spacing", "Tighter?", "--option", "A=Yes | tighter", "--option", "B=No | as is", "--recommend", "A");
  assert.deepEqual(await handleGetAttention(input, context), { configured: true, questions: 1, stuck: 0, run: "ticketsLeft", agents: [] }, "no tickets yet");
  await w.run("ticket", "add", "Ticket 01", "--estimate", "10");
  await w.run("ticket", "add", "Ticket 02", "--estimate", "10");
  await w.run("ticket", "update", "T01", "--status", "done");
  assert.equal((await handleGetAttention(input, context)).run, "ticketsLeft", "a ticket still to do");
  await w.run("ticket", "update", "T02", "--status", "skipped");
  assert.deepEqual(
    await handleGetAttention(input, context),
    { configured: true, questions: 1, stuck: 0, run: "ticketsSettled", agents: [] },
    "every ticket done or skipped, finish not called",
  );
  await w.run("question", "answer", "Q1", "A");
  await w.run("finish", "Done");
  assert.equal((await handleGetAttention(input, context)).run, "closed", "finished");
});

test("unchanged dashboards are reused until exact stale and overdue boundaries, including clock rollback", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await w.run("ticket", "add", "Work", "--estimate", "20", "--status", "working");
  const first = (await w.dashboard(0)).dashboard;
  assert.strictEqual((await w.dashboard(14)).dashboard, first, "ordinary polls reuse the reduction");
  const stale = (await w.dashboard(15)).dashboard;
  assert.notStrictEqual(stale, first);
  assert.equal(stale.stale, true);
  assert.equal(first.stale, false, "cached snapshots are never mutated");
  assert.strictEqual((await w.dashboard(20)).dashboard, stale, "exactly at the estimate is not overdue");
  const overdue = (await readProgress(w.dashboardAt, new Date(minutes(20).getTime() + 1))).dashboard;
  assert.equal(overdue.stuck.length, 1);
  assert.equal(overdue.stuck[0].kind, "overdue");
  assert.strictEqual((await w.dashboard(60)).dashboard, overdue, "no further time changes remain");
  const rewound = (await w.dashboard(1)).dashboard;
  assert.equal(rewound.stale, false);
  assert.deepEqual(rewound.stuck, []);
});

test("each working ticket's overdue moment ends the cached dashboard", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await w.run("ticket", "add", "Short", "--estimate", "5", "--status", "working");
  await w.run("ticket", "add", "Long", "--estimate", "10", "--status", "working");
  const after = (minute: number) => readProgress(w.dashboardAt, new Date(minutes(minute).getTime() + 1));
  const first = (await w.dashboard(0)).dashboard;
  assert.strictEqual((await w.dashboard(5)).dashboard, first);
  const one = (await after(5)).dashboard;
  assert.deepEqual(
    one.stuck.map((item) => item.ticketId),
    ["T01"],
  );
  assert.strictEqual((await w.dashboard(10)).dashboard, one);
  const both = (await after(10)).dashboard;
  assert.deepEqual(
    both.stuck.map((item) => item.ticketId),
    ["T01", "T02"],
  );
});

test("rewriting or deleting the file invalidates the reduced dashboard", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run A");
  const first = (await w.dashboard()).dashboard;
  const path = join(w.store, "progress.jsonl");
  const text = await readFile(path, "utf8");
  await writeFile(path, text.replace("Run A", "Run B"));
  const changed = (await w.dashboard()).dashboard;
  assert.notStrictEqual(changed, first);
  assert.equal(changed.run?.title, "Run B");
  await rm(path);
  assert.equal((await w.dashboard()).configured, false);
  await writeFile(path, text);
  assert.equal((await w.dashboard()).dashboard.run?.title, "Run A");
});

test("the command runs as a script and stamps the real time", async (t) => {
  const w = await worktree(t);
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const before = Date.now();
  const { stdout } = await promisify(execFile)(process.execPath, [cli, "start", "Real clock"], { cwd: w.directory });
  assert.equal(stdout.trim(), `Started run: Real clock\n${WORK_AROUND_LINE}`);
  const updatedAt = Date.parse((await w.dashboard()).dashboard.updatedAt ?? "");
  assert.ok(updatedAt >= before - 1000 && updatedAt <= Date.now() + 1000);
});

test("each event records the Paseo agent and workspace that wrote it, from PASEO_AGENT_ID and PASEO_WORKSPACE_ID", async (t) => {
  const w = await worktree(t);
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const run = (env: NodeJS.ProcessEnv, ...argv: string[]) => promisify(execFile)(process.execPath, [cli, ...argv], { cwd: w.directory, env });
  const { PASEO_AGENT_ID: _, ...outside } = process.env;
  await run({ ...process.env, PASEO_AGENT_ID: "agent-a" }, "start", "Run");
  await run(outside, "ticker", "set", "From a terminal");
  const stores = join(HOME, ".local", "state", "paseo-progress");
  const before = (await readdir(stores)).toSorted();
  await run({ ...outside, PASEO_WORKSPACE_ID: "wks_0123456789abcdef" }, "ticker", "set", "From a workspace");
  await run({ ...outside, PASEO_WORKSPACE_ID: "wks_../../x" }, "ticker", "set", "From a bad ID");
  const lines = (await readFile(join(w.store, "progress.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    lines.map((line) => [line.by, line.ws]),
    [
      ["agent-a", undefined],
      [undefined, undefined],
      [undefined, "wks_0123456789abcdef"],
      [undefined, undefined],
    ],
    "an ID Progress can't read writes the folder's dashboard",
  );
  assert.deepEqual((await readdir(stores)).toSorted(), before, "and makes no folder");
});

test("an agent hears about tickets another session added, once, on its next command", async (t) => {
  const w = await worktree(t);
  await w.runAs("a", "start", "Run");
  await w.runAs("a", "ticket", "add", "Ticket 01: Mine", "--estimate", "30");
  assert.doesNotMatch((await w.runAs("a", "ticket", "update", "T01", "--status", "working")).text, /Another session/, "its own tickets are not news");

  await w.runAs("b", "ticket", "add", "Ticket 02: Theirs", "--estimate", "20");
  await w.run("ticket", "add", "Ticket 03: From a terminal", "--estimate", "20");
  await w.runAs("b", "ticket", "add", "Ticket 04: Already done", "--estimate", "20", "--status", "done");
  await w.runAs("b", "ticket", "add", "Ticket 05: Removed again", "--estimate", "20");
  await w.runAs("b", "ticket", "remove", "T05");

  const shown = await w.runAs("a", "show");
  assert.match(
    shown.text,
    /Another session added 2 tickets since your last update:\n  T02  Ticket 02: Theirs\n  T03  Ticket 03: From a terminal\nThey are part of this run: work them in order after your current ticket\.$/,
  );
  const told = await w.runAs("a", "ticker", "set", "Building");
  assert.equal(
    told.text,
    "Ticker: Building\n\nAnother session added 2 tickets since your last update:\n  T02  Ticket 02: Theirs\n  T03  Ticket 03: From a terminal\nThey are part of this run: work them in order after your current ticket.",
  );
  assert.equal((await w.runAs("a", "ticker", "set", "Still building")).text, "Ticker: Still building", "each alert shows once");

  await w.runAs("b", "ticket", "add", "Ticket 06: One more", "--estimate", "20");
  assert.match(
    (await w.runAs("a", "ticket", "update", "T01", "--stage", "Review")).text,
    /added a ticket since your last update:\n  T06  Ticket 06: One more\nIt is part of this run: work it in order after your current ticket\.$/,
  );
});

test("an agent new to the run, a command outside Paseo, and a new run hear nothing", async (t) => {
  const w = await worktree(t);
  await w.runAs("a", "start", "Run", "--item-label", "Step");
  await w.runAs("a", "ticket", "add", "First", "--estimate", "30");
  assert.doesNotMatch((await w.runAs("b", "ticker", "set", "Joining")).text, /Another session/, "b reads show first");
  assert.doesNotMatch((await w.runAs("b", "show")).text, /Another session/);
  await w.runAs("b", "ticket", "add", "Second", "--estimate", "30");
  assert.doesNotMatch((await w.run("ticker", "set", "From a terminal")).text, /Another session/);
  assert.doesNotMatch((await w.runAs("a", "start", "Next run", "--item-label", "Step")).text, /Another session/);
  await w.runAs("b", "ticket", "add", "Third", "--estimate", "30");
  assert.match(
    (await w.runAs("a", "ticker", "set", "Back")).text,
    /Another session added a step since your last update:\n  T01  Third\nIt is part of this run: work it in order after your current step\.$/,
  );
});

test("a ticket links to where it's written up: a file in the worktree or a link, changed or cleared later", async (t) => {
  const w = await worktree(t);
  await mkdir(join(w.directory, "specs"));
  await writeFile(join(w.directory, "specs", "01-login.md"), "# Login\n");
  await w.run("start", "Run");
  assert.equal(
    (await w.run("ticket", "add", "Ticket 01: Login", "--estimate", "30", "--source", "specs/01-login.md")).text,
    "Added T01: Ticket 01: Login (30m), source specs/01-login.md",
  );
  await w.run("ticket", "add", "Ticket 02: Reset", "--estimate", "20", "--source", "https://linear.app/acme/issue/ENG-12=ENG-12");
  await w.run("ticket", "add", "Ticket 03: No write-up", "--estimate", "20");
  let { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.tickets.map((ticket) => ticket.source),
    [{ path: "specs/01-login.md" }, { url: "https://linear.app/acme/issue/ENG-12", label: "ENG-12" }, undefined],
  );
  assert.deepEqual(findAttachment(dashboard, "T01.source"), { ref: "T01.source", title: "01-login.md", path: "specs/01-login.md", url: undefined });
  assert.equal(findAttachment(dashboard, "T03.source"), null);
  assert.match(
    (await w.run("show")).text,
    /T01 .*Ticket 01: Login\n      Source: specs\/01-login.md\n.*T02 .*\n      Source: https:\/\/linear.app\/acme\/issue\/ENG-12 \(ENG-12\)\n.*T03 .*No write-up(\n|$)/,
  );

  assert.deepEqual(await previewDeliverable(w.dashboardAt, "T01.source"), { kind: "markdown", markdown: "# Login\n", bytes: 8, truncated: false });

  assert.equal((await w.run("ticket", "update", "T03", "--source", "specs/01-login.md=Shared spec")).text, "Updated T03: source specs/01-login.md");
  await w.run("ticket", "update", "T02", "--source", "");
  ({ dashboard } = await w.dashboard());
  assert.deepEqual(
    dashboard.tickets.map((ticket) => ticket.source),
    [{ path: "specs/01-login.md" }, undefined, { path: "specs/01-login.md", label: "Shared spec" }],
  );
});

test("Progress's own Markdown reads as headings, paragraphs, list items and code", () => {
  const blocks = parseBlocks(
    [
      "# Ticket 01: Login",
      "",
      "Let people sign in with **email** and a [magic link](https://x.y).",
      "It wraps onto",
      "two lines.",
      "",
      "## Acceptance",
      "- [ ] Sends the `link`",
      "  within a minute",
      "  1. Nested _step_",
      "---",
      "```",
      "npm test",
      "```",
    ].join("\n"),
  );
  assert.deepEqual(blocks, [
    { kind: "heading", level: 1, spans: [{ text: "Ticket 01: Login" }] },
    {
      kind: "paragraph",
      spans: [{ text: "Let people sign in with " }, { text: "email", strong: true }, { text: " and a magic link. It wraps onto two lines." }],
    },
    { kind: "heading", level: 2, spans: [{ text: "Acceptance" }] },
    { kind: "item", marker: "☐", depth: 0, spans: [{ text: "Sends the " }, { text: "link", code: true }, { text: " within a minute" }] },
    { kind: "item", marker: "1.", depth: 1, spans: [{ text: "Nested step" }] },
    { kind: "code", text: "npm test" },
  ]);
});

test("a code block inside a list item drops the item's indentation", () => {
  assert.deepEqual(parseBlocks(["- Run it:", "  ```sh", "  npm test \\", "      --watch", " x", "  ```"].join("\n")), [
    { kind: "item", marker: "•", depth: 0, spans: [{ text: "Run it:" }] },
    { kind: "code", text: "npm test \\\n    --watch\nx" },
  ]);
});

test("each ticket and the ticker remember the agent that last wrote them", async (t) => {
  const w = await worktree(t);
  await w.runAs("a", "start", "Run");
  await w.runAs("a", "ticket", "add", "One", "--estimate", "30");
  await w.run("ticket", "add", "Two", "--estimate", "30");
  await w.runAs("b", "ticket", "update", "T01", "--status", "working");
  await w.run("ticket", "update", "T01", "--stage", "Review");
  await w.runAs("b", "ticker", "set", "Reviewing");
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.tickets.map((ticket) => ticket.agentId),
    ["b", undefined],
  );
  assert.equal(dashboard.ticker?.by, "b");
});

test("plain steps, with no write-ups, stages or Paseo agent, still get a dialog with a time bar and nothing missing", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Clean up the garage", "--item-label", "Step");
  await w.run("ticket", "add", "Sort the shelves", "--estimate", "30");
  await w.run("ticket", "update", "T01", "--status", "working");
  await w.run("ticker", "set", "Sorting tools");
  w.at(12);
  const { dashboard } = await w.dashboard();
  const [step] = dashboard.tickets;
  assert.equal(step.source, undefined, "no write-up section");
  assert.equal(step.agentId, undefined, "no agent row");
  assert.equal(dashboard.ticker?.by, undefined, "the status line goes by the one working step");
  assert.deepEqual(
    ticketStory(step, { deliverables: [], questions: [], activity: [] }, minutes(12).getTime()).timeline.map(({ label, minutes: elapsed }) => ({
      label,
      minutes: elapsed,
    })),
    [
      { label: { kind: "added" }, minutes: 0 },
      { label: { kind: "status", status: "working" }, minutes: 12 },
    ],
    "one working span for the time bar",
  );
});

async function screenshotRun(t: TestContext) {
  const w = await worktree(t);
  await w.run("start", "Loan Options");
  await w.run("ticket", "add", "Ticket 01", "--estimate", "120");
  await w.run("ticket", "add", "Ticket 02", "--estimate", "150");
  await w.run("ticket", "add", "Ticket 03", "--estimate", "120");
  await w.run("ticket", "add", "Ticket 04", "--estimate", "75");
  await w.run("ticket", "update", "T01", "--status", "done");
  await w.run("ticket", "update", "T02", "--status", "done");
  await w.run("ticket", "update", "T03", "--status", "working");
  return w;
}

test("progress matches the reference dashboard: 58%, 4h 30m of 7h 45m", async (t) => {
  const w = await screenshotRun(t);
  const { progress } = (await w.dashboard()).dashboard;
  assert.equal(progress.percent, 58);
  assert.equal(formatWorkDone(progress.doneMin, progress.totalMin), "4h 30m of 7h 45m");
  assert.deepEqual(
    progress.segments.map(({ id, estimateMin, status }) => `${id}:${estimateMin}:${status}`),
    ["T01:120:done", "T02:150:done", "T03:120:working", "T04:75:not_started"],
  );
});

test("skipped tickets leave the progress bar and the totals", async (t) => {
  const w = await screenshotRun(t);
  await w.run("ticket", "update", "T04", "--status", "skipped");
  const { progress } = (await w.dashboard()).dashboard;
  assert.equal(progress.totalMin, 390);
  assert.equal(progress.percent, 69);
  assert.deepEqual(
    progress.segments.map((segment) => segment.id),
    ["T01", "T02", "T03"],
  );
});

test("the dashboard turns stale exactly 15 minutes after the last event", async (t) => {
  const w = await screenshotRun(t);
  w.at(10);
  await w.run("ticket", "update", "T03", "--note", "Still going");
  assert.equal((await w.dashboard(24)).dashboard.stale, false);
  assert.equal((await w.dashboard(25)).dashboard.stale, true);
  w.at(26);
  await w.run("ticket", "update", "T03", "--note", "Back");
  assert.equal((await w.dashboard(26)).dashboard.stale, false, "a new event clears it");
});

test("once every ticket is done, the dashboard says how long the run really took", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await w.run("ticket", "add", "One", "--estimate", "30");
  await w.run("ticket", "add", "Two", "--estimate", "30");
  await w.run("ticket", "add", "Extra", "--estimate", "30");
  w.at(40);
  await w.run("ticket", "update", "T01", "--status", "done");
  assert.equal((await w.dashboard()).dashboard.progress.tookMin, undefined, "not while work remains");
  w.at(70);
  await w.run("ticket", "update", "T02", "--status", "done");
  w.at(85);
  await w.run("ticket", "update", "T03", "--status", "skipped");
  const { progress } = (await w.dashboard(200)).dashboard;
  assert.equal(progress.tookMin, 85, "from the start to the last ticket settling, not to now");
  assert.match((await w.run("show")).text, /100% of estimated work done, took 1h 25m/);
});

test("a run whose tickets are all done or skipped never turns stale", async (t) => {
  const w = await screenshotRun(t);
  w.at(10);
  for (const id of ["T01", "T02", "T03"]) await w.run("ticket", "update", id, "--status", "done");
  await w.run("ticket", "update", "T04", "--status", "skipped");
  assert.equal((await w.dashboard(60)).dashboard.stale, false);
});

test("display helpers format durations and hours the way the panel shows them", () => {
  const morning = new Date(2026, 9, 5, 2, 8).toISOString();
  assert.equal(formatTimeOfDay(morning, new Date(2026, 9, 5, 23, 0).getTime()), "2:08 AM", "same day: just the time");
  assert.equal(formatTimeOfDay(morning, new Date(2026, 9, 6, 9, 0).getTime()), "Oct 5, 2:08 AM", "another day: the date too");
  assert.equal(formatMinutes(0.5), "<1m");
  assert.equal(formatMinutes(12), "12m");
  assert.equal(formatMinutes(602), "10h 2m");
  assert.equal(formatMinutes(120), "2h");
  assert.equal(formatMinutes(66), "1h 6m", "estimates read exactly as set");
  assert.equal(formatWorkDone(10, 10), "10m of 10m");
  assert.equal(formatWorkDone(0, 45), "0m of 45m");
  assert.equal(formatWorkDone(30, 120), "30m of 2h");
  assert.equal(formatWorkDone(90, 120), "1h 30m of 2h");
  assert.equal(formatWorkDone(120, 120, 95), "1h 35m", "once done, the real time replaces the estimate");
});

test("a working ticket shows its stage and when that stage started", async (t) => {
  const w = await screenshotRun(t);
  w.at(5);
  await w.run("ticket", "update", "T03", "--stage", "Build");
  w.at(40);
  await w.run("ticket", "update", "T03", "--stage", "Fixes");
  w.at(45);
  await w.run("ticket", "update", "T03", "--stage", "Fixes", "--note", "Same stage, no restart");
  const ticket = (await w.dashboard()).dashboard.tickets.find((candidate) => candidate.id === "T03");
  assert.equal(ticket?.stage, "Fixes");
  assert.equal(ticket?.stageSince, minutes(40).toISOString());
  assert.equal(ticket?.workingSince, minutes(0).toISOString());
  await w.run("ticket", "update", "T03", "--stage", "");
  const cleared = (await w.dashboard()).dashboard.tickets.find((candidate) => candidate.id === "T03");
  assert.equal(cleared?.stage, undefined);
});

test("a working ticket becomes stuck once it goes longer than its estimate without an update", async (t) => {
  const w = await screenshotRun(t);
  assert.deepEqual((await w.dashboard(120)).dashboard.stuck, [], "exactly at the estimate is not stuck");
  const { dashboard } = await w.dashboard(617);
  assert.deepEqual(dashboard.stuck, [
    {
      kind: "overdue",
      key: "overdue:T03",
      ticketId: "T03",
      title: "Ticket 03",
      since: minutes(0).toISOString(),
      estimateMin: 120,
    },
  ]);
  assert.equal(headlineText(dashboard), "2 of 4 tickets done, 1 stuck");
  assert.deepEqual(dashboard.headline.at(-1), { text: "1 stuck", tone: "danger" });
});

test("a stage change, note or tagged activity restarts a working ticket's stuck clock", async (t) => {
  const w = await screenshotRun(t);
  w.at(100);
  await w.run("ticket", "update", "T03", "--stage", "Build");
  assert.deepEqual((await w.dashboard(200)).dashboard.stuck, [], "past the estimate since starting, but updated 100 min ago");
  w.at(210);
  await w.run("activity", "add", "Tests pass", "--ticket", "T03");
  w.at(215);
  await w.run("activity", "add", "Untagged work");
  const { dashboard } = await w.dashboard(340);
  assert.deepEqual(
    dashboard.stuck.map((item) => item.since),
    [minutes(210).toISOString()],
    "timed from the last update that belongs to the ticket",
  );
});

test("blocked tickets and flagged blockers are stuck until cleared", async (t) => {
  const w = await screenshotRun(t);
  w.at(3);
  await w.run("ticket", "update", "T04", "--status", "blocked", "--note", "Waiting on the API key");
  assert.equal((await w.run("stuck", "set", "Staging is down", "--ticket", "t03")).text, "Flagged S1: Staging is down");
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.stuck.map((item) => item.key),
    ["blocked:T04", "manual:S1"],
  );
  assert.equal(dashboard.stuck[0].since, minutes(3).toISOString());
  assert.equal(dashboard.stuck[1].title, "Ticket 03");
  assert.equal((await w.run("stuck", "clear", "s1")).text, "Cleared S1: Staging is down");
  assert.match((await w.run("stuck", "clear", "S1")).text, /No flagged blocker S1\. Flagged: none/);
  await w.run("ticket", "update", "T04", "--status", "working");
  assert.deepEqual((await w.dashboard()).dashboard.stuck, []);
  assert.match((await w.run("stuck", "set", "Again")).text, /^Flagged S2/, "ids are not reused");
});

test("questions carry the agent's recommendation and wait for the answer, then are answered by reference", async (t) => {
  const w = await screenshotRun(t);
  const ask = await w.run(
    "question",
    "ask",
    "Row spacing",
    "Should we even out the spacing?",
    "--option",
    "A=Even it out | Cards look balanced",
    "--option",
    "b=Leave it | No change",
    "--recommend",
    "a",
    "--background",
    "13px left, 20px right.",
    "--file",
    ".scratch/shots/row.png=Before",
    "--raised-by",
    "Ticket 01 design review",
  );
  assert.deepEqual(ask, { code: 0, text: `Asked Q1 (Row spacing). You recommend A. Mode: Work around. ${HOLD_RULE}` });
  await w.run("question", "ask", "PDF check", "Do the PDFs match the page?", "--recommend", "Looks right");
  let { dashboard } = await w.dashboard();
  assert.equal(headlineText(dashboard), "2 of 4 tickets done, 2 questions waiting for you");
  assert.deepEqual(
    dashboard.questions.open.map((question) => [question.id, question.recommended]),
    [
      ["Q1", "A"],
      ["Q2", "Looks right"],
    ],
  );
  assert.deepEqual(dashboard.questions.open[0].options[1], { letter: "B", label: "Leave it", consequence: "No change" });
  assert.deepEqual(dashboard.questions.open[0].files, [{ path: ".scratch/shots/row.png", label: "Before" }]);

  assert.equal(
    (await w.run("question", "update", "Q1", "--background", "Walkthrough: 13px left, 20px right.", "--file", "shots/after.png=After")).text,
    "Updated Q1 (Row spacing)",
  );
  ({ dashboard } = await w.dashboard());
  assert.equal(dashboard.questions.open[0].background, "Walkthrough: 13px left, 20px right.");
  assert.deepEqual(
    dashboard.questions.open[0].files.map((file) => file.label),
    ["Before", "After"],
  );
  assert.equal(dashboard.questions.open[0].recommended, "A", "updates keep the recommendation");
  assert.match((await w.run("question", "update", "Q1")).text, /Nothing to change/);
  assert.match((await w.run("question", "proceed", "Q1")).text, /Unknown command/, "there's no going ahead without the answer");

  w.at(20);
  assert.equal((await w.run("question", "answer", "q1", "b", "--words", "Leave it alone.")).text, "Answered Q1: B (not your recommendation, A). Build it now.");
  w.at(21);
  assert.equal((await w.run("question", "answer", "Q2", "Looks right")).text, "Answered Q2: Looks right (as you recommended). Build it now.");
  ({ dashboard } = await w.dashboard());
  assert.deepEqual(dashboard.questions.open, []);
  assert.deepEqual(
    dashboard.questions.answered.map((question) => question.id),
    ["Q2", "Q1"],
    "most recent answer first",
  );
  assert.deepEqual(dashboard.questions.answered[1].answer, { choice: "B", words: "Leave it alone.", changedCourse: undefined, at: minutes(20).toISOString() });
  assert.equal(headlineText(dashboard), "2 of 4 tickets done");
});

function eventLine(event: object) {
  return JSON.stringify({ v: 1, ts: minutes(0).toISOString(), ...event });
}

test("a question names the Paseo agent that asked it, so its answer can be sent there", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  const ask = ["question", "ask", "Spacing", "Even?", "--option", "A=Even | Balanced", "--option", "B=Leave | No change", "--recommend", "A"];
  await w.runAs("agent-1", ...ask);
  await w.runAs(undefined, ...ask);
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.questions.open.map((question) => question.agentId),
    ["agent-1", undefined],
  );
});

test("questions from before recommendations show their default as the pick, and keep a changed course", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await appendFile(
    join(w.store, "progress.jsonl"),
    [
      eventLine({ type: "question.ask", id: "Q1", title: "Old", question: "Old?", default: "Yes", waits: true }),
      eventLine({ type: "question.answer", id: "Q1", choice: "No", changedCourse: true }),
    ].join("\n") + "\n",
  );
  const { dashboard } = await w.dashboard();
  assert.equal(dashboard.issues.length, 0);
  assert.deepEqual(
    dashboard.questions.answered.map((question) => [question.recommended, question.answer?.changedCourse]),
    [["Yes", true]],
  );
});

// The mode the user picked in Paseo's Settings, as the server mirrors it, until the test ends.
async function questionMode(t: TestContext, mode: QuestionMode) {
  await writeQuestionMode(mode);
  t.after(() => rm(questionModePath(), { force: true }));
}

async function lastEvent(w: Awaited<ReturnType<typeof worktree>>) {
  const lines = (await readFile(join(w.store, "progress.jsonl"), "utf8")).trim().split("\n");
  return JSON.parse(lines.at(-1)!);
}

test("in Stop mode the agent asks what it has, then stops all work until an answer", async (t) => {
  await questionMode(t, "stop");
  const w = await screenshotRun(t);
  assert.equal(
    (await w.run("start", "Next")).text,
    `Started run: Next\nQuestion mode: Stop, set by the user in Paseo's Settings. For each question, do what "question ask" prints.`,
  );
  const ask = await w.run("question", "ask", "Spacing", "Even it out?", "--option", "A=Yes", "--option", "B=No", "--recommend", "A");
  assert.equal(ask.text, `Asked Q1 (Spacing). You recommend A. Mode: Stop. ${STOP_RULE}`);
  assert.deepEqual([(await lastEvent(w)).mode, (await lastEvent(w)).big], ["stop", undefined]);
  const big = await w.run("question", "ask", "Push", "Push it?", "--recommend", "Yes", "--big", "pushes to GitHub");
  assert.equal(big.text, `Asked Q2 (Push). You recommend Yes. Mode: Stop. ${STOP_RULE}`, "--big changes nothing");
  assert.equal((await lastEvent(w)).big, "pushes to GitHub", "--big is still recorded");
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.questions.open.map((question) => [question.id, question.state, question.big]),
    [
      ["Q1", "stopped", undefined],
      ["Q2", "stopped", "pushes to GitHub"],
    ],
  );
  const show = (await runShow(w, 0)).text;
  assert.ok(show.includes("Question mode: Stop,"), show);
  assert.ok(show.includes("Even it out? You recommended A, agent stopped until the answer"), show);
  assert.ok(show.includes("Push it? You recommended Yes, agent stopped until the answer. Big: pushes to GitHub"), show);
  assert.equal((await w.run("question", "answer", "Q1", "B")).text, "Answered Q1: B (not your recommendation, A). Build it now.");
  assert.equal((await lastEvent(w)).changedCourse, undefined);
});

test("with no question mode set, the agent works around questions", async (t) => {
  const w = await screenshotRun(t);
  assert.equal(await readQuestionMode(), "work-around");
  assert.equal(
    (await w.run("question", "ask", "Spacing", "Even it out?", "--recommend", "Yes")).text,
    `Asked Q1 (Spacing). You recommend Yes. Mode: Work around. ${HOLD_RULE}`,
  );
  assert.equal((await lastEvent(w)).mode, "work-around");
  assert.equal(
    (await w.run("question", "ask", "Push", "Push it?", "--recommend", "Yes", "--big", "pushes to GitHub")).text,
    `Asked Q2 (Push). You recommend Yes. Mode: Work around. ${HOLD_RULE}`,
    "--big changes nothing",
  );
  assert.equal((await lastEvent(w)).big, "pushes to GitHub", "--big is still recorded");
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.questions.open.map((question) => question.state),
    ["waiting", "waiting"],
  );
  const show = (await runShow(w, 0)).text;
  assert.ok(show.includes(WORK_AROUND_LINE), show);
  assert.ok(show.includes("Even it out? You recommended Yes, waiting for the answer"), show);
  assert.ok(show.includes("Push it? You recommended Yes, waiting for the answer. Big: pushes to GitHub"), show);
  assert.equal((await w.run("question", "answer", "Q1", "No")).text, "Answered Q1: No (not your recommendation, Yes). Build it now.");
  assert.equal((await lastEvent(w)).changedCourse, undefined);
});

test("in Keep building mode the agent builds its recommendation, and changes course when the answer differs", async (t) => {
  await questionMode(t, "keep-building");
  const w = await screenshotRun(t);
  assert.match((await w.run("start", "Next")).text, /^Started run: Next\nQuestion mode: Keep building, set by the user in Paseo's Settings\./);
  const ask = await w.run("question", "ask", "Row spacing", "Even out the spacing?", "--option", "A=Even it out", "--option", "B=Leave it", "--recommend", "A");
  assert.equal(
    ask.text,
    "Asked Q1 (Row spacing). You recommend A. Mode: Keep building. Build A now and keep working. If the user picks another option, undo the work built on A and build their choice first. If the rest of the work is done while it's still open, leave it open and tell the user in chat; don't withdraw it.",
  );
  assert.equal((await lastEvent(w)).mode, "keep-building");
  await w.run("question", "ask", "Theme", "Dark by default?", "--option", "A=Yes", "--option", "B=No", "--recommend", "B");
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.questions.open.map((question) => question.state),
    ["building", "building"],
  );
  const show = await runShow(w, 0);
  assert.ok(show.text.includes("Question mode: Keep building"), show.text);
  assert.ok(show.text.includes("Even out the spacing? You recommended A, building with it"), show.text);

  assert.equal(
    (await w.run("question", "answer", "Q1", "B")).text,
    "Answered Q1: B (not your recommendation, A). Undo the work built on your recommendation and build B before anything else.",
  );
  assert.equal((await lastEvent(w)).changedCourse, true);
  w.at(1);
  assert.equal((await w.run("question", "answer", "Q2", "B")).text, "Answered Q2: B (as you recommended). Carry on with it.");
  assert.equal((await lastEvent(w)).changedCourse, undefined);
  const answered = (await w.dashboard()).dashboard.questions.answered;
  assert.deepEqual(
    answered.map((question) => [question.id, question.answer?.changedCourse]),
    [
      ["Q2", undefined],
      ["Q1", true],
    ],
  );
});

test("an open question's recommendation can change, and the answer is compared with the new one", async (t) => {
  const w = await screenshotRun(t);
  await w.run("question", "ask", "Spacing", "Even it out?", "--option", "A=Yes", "--option", "B=No", "--recommend", "B");
  await w.run("question", "ask", "Check", "Do the PDFs match?", "--recommend", "Yes");
  assert.equal(
    (await w.run("question", "update", "Q1", "--recommend", "a", "--background", "On a closer look, the gap is uneven.")).text,
    `Q1 now recommends A (was B). Mode: Work around. ${HOLD_RULE}`,
  );
  assert.equal((await w.run("question", "update", "Q2", "--recommend", "Mostly")).text, `Q2 now recommends Mostly (was Yes). Mode: Work around. ${HOLD_RULE}`);
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.questions.open.map((question) => [question.id, question.recommended, question.state]),
    [
      ["Q1", "A", "waiting"],
      ["Q2", "Mostly", "waiting"],
    ],
  );
  assert.equal(dashboard.questions.open[0].background, "On a closer look, the gap is uneven.");
  assert.ok((await runShow(w, 0)).text.includes("Even it out? You recommended A, waiting for the answer"));

  const cases: Array<[string[], RegExp]> = [
    [["question", "update", "Q1", "--recommend", "C"], /--recommend must be one of the option letters: A, B/],
    [["question", "update", "Q1", "--recommend", "Yes"], /--recommend must be one of the option letters: A, B/],
    [["question", "update", "Q1", "--recommend", "A"], /Q1 already recommends A/],
    [["question", "update", "Q1", "--recommend", " "], /Missing --recommend/],
  ];
  for (const [argv, message] of cases) {
    const result = await w.run(...argv);
    assert.equal(result.code, 1, argv.join(" "));
    assert.match(result.text, message);
  }
  assert.equal((await w.dashboard()).dashboard.questions.open[0].recommended, "A", "a refused change writes nothing");

  assert.equal((await w.run("question", "answer", "Q1", "A")).text, "Answered Q1: A (as you recommended). Build it now.");
  const answered = await w.run("question", "update", "Q1", "--recommend", "B");
  assert.equal(answered.code, 1);
  assert.match(answered.text, /Q1 was already answered, so its recommendation can't change/);
});

test("in Keep building mode a changed recommendation moves the work built on the old one", async (t) => {
  await questionMode(t, "keep-building");
  const w = await screenshotRun(t);
  await w.run("question", "ask", "Spacing", "Even it out?", "--option", "A=Yes", "--option", "B=No", "--recommend", "B");
  assert.equal(
    (await w.run("question", "update", "Q1", "--recommend", "A")).text,
    "Q1 now recommends A (was B). Undo the work built on B and build A instead.",
  );
  assert.equal((await lastEvent(w)).recommend, "A");
  const question = (await w.dashboard()).dashboard.questions.open[0];
  assert.deepEqual([question.recommended, question.state], ["A", "building"]);
  assert.equal((await w.run("question", "answer", "Q1", "A")).text, "Answered Q1: A (as you recommended). Carry on with it.");
  assert.equal((await lastEvent(w)).changedCourse, undefined);
});

test("in Keep building mode a big question holds like Work around, and says why", async (t) => {
  await questionMode(t, "keep-building");
  const w = await screenshotRun(t);
  const ask = await w.run("question", "ask", "Publish", "Publish to npm?", "--recommend", "Yes", "--big", "publishes to npm");
  assert.equal(ask.text, `Asked Q1 (Publish). You recommend Yes. Mode: Keep building. This question is big, so hold it like Work around. ${HOLD_RULE}`);
  const event = await lastEvent(w);
  assert.deepEqual([event.mode, event.big], ["keep-building", "publishes to npm"]);
  const question = (await w.dashboard()).dashboard.questions.open[0];
  assert.deepEqual([question.state, question.big], ["waiting", "publishes to npm"]);
  assert.ok((await runShow(w, 0)).text.includes("Publish to npm? You recommended Yes, waiting for the answer. Big: publishes to npm"));
  assert.match((await w.run("question", "ask", "Other", "Other?", "--recommend", "Yes", "--big", " ")).text, /Missing --big reason/);
  assert.equal((await w.run("question", "answer", "Q1", "No")).text, "Answered Q1: No (not your recommendation, Yes). Build it now.");
  assert.equal((await lastEvent(w)).changedCourse, undefined);
});

test("question ask --help names the three modes and the three big tests", async (t) => {
  const w = await worktree(t);
  const help = (await w.run("question", "ask", "--help")).text;
  assert.match(
    help,
    /Stop \(stop all work until an answer\), Work around \(build nothing the question affects, work on the rest\), or Keep building \(build your recommendation now, change course if the user picks another\)/,
  );
  assert.ok(
    help.includes(
      "A question is big when one of these holds, and only then: (1) building your recommendation before the answer would mean something leaves this computer: pushing, publishing, deploying, changing live data, sending messages, spending money; (2) the answer sets something people or programs outside this repo will rely on: a saved data format, a database schema, a public API, command or setting name, or removing or renaming something people already use; (3) most of the tickets or steps still ahead would be built on the answer. Every other question is small, large code changes included. When you can't name the test it meets, it's small. Name the test in the --big reason.",
    ),
    help,
  );
});

function oldQuestionLine(event: object) {
  return JSON.stringify({ v: 1, ts: minutes(0).toISOString(), title: "Old", question: "Old?", type: "question.ask", ...event });
}

test("questions from earlier versions keep their state: a default without waits was built, the rest waited", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await appendFile(
    join(w.store, "progress.jsonl"),
    [oldQuestionLine({ id: "Q1", default: "A" }), oldQuestionLine({ id: "Q2", default: "A", waits: true }), oldQuestionLine({ id: "Q3", recommend: "A" })].join(
      "\n",
    ) + "\n",
  );
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.questions.open.map((question) => [question.id, question.state]),
    [
      ["Q1", "building"],
      ["Q2", "waiting"],
      ["Q3", "waiting"],
    ],
  );
});

test("the server mirrors the question mode for the command, falling back to Work around, and removes it on cleanup", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "progress-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  type State = { status: "ready"; revision: string; values: { mode: QuestionMode } } | { status: "invalid"; revision: string; error: string };
  const listeners: Array<(state: State) => unknown> = [];
  const settings = {
    read: async (): Promise<State> => ({ status: "ready", revision: "1", values: { mode: "keep-building" } }),
    subscribe(listener: (typeof listeners)[number]) {
      listeners.push(listener);
      return () => void listeners.splice(listeners.indexOf(listener), 1);
    },
  };
  assert.equal(await readQuestionMode(home), "work-around", "no mirror yet");
  const mirror = mirrorQuestionMode(settings, home);
  await mirror.settled;
  assert.equal(await readQuestionMode(home), "keep-building");
  await listeners[0]({ status: "ready", revision: "2", values: { mode: "stop" } });
  assert.equal(await readQuestionMode(home), "stop");
  await listeners[0]({ status: "ready", revision: "3", values: { mode: "keep-building" } });
  await listeners[0]({ status: "invalid", revision: "4", error: "bad" });
  assert.equal(await readQuestionMode(home), "work-around", "invalid settings work around");
  assert.deepEqual(await readdir(join(home, ".local", "state", "paseo-progress")), ["settings.json"], "no temp files left");
  await writeFile(questionModePath(home), "{ not json");
  assert.equal(await readQuestionMode(home), "work-around", "a damaged mirror works around");

  void listeners[0]({ status: "ready", revision: "5", values: { mode: "stop" } });
  await mirror.stop();
  assert.equal(listeners.length, 0);
  assert.deepEqual(await readdir(join(home, ".local", "state", "paseo-progress")), [], "a write pending at cleanup doesn't bring the mirror back");
  assert.equal(await readQuestionMode(home), "work-around", "agents fall back to the default while the plugin is off");

  const restarted = mirrorQuestionMode(settings, home);
  await restarted.settled;
  assert.equal(await readQuestionMode(home), "keep-building", "startup writes the saved setting again");
  await restarted.stop();
});

test("cleanup during the first read leaves no mirror behind", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "progress-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  let finishRead!: () => void;
  const read = new Promise<void>((resolve) => {
    finishRead = resolve;
  });
  const mirror = mirrorQuestionMode(
    {
      read: async () => {
        await read;
        return { status: "ready" as const, revision: "1", values: { mode: "stop" as const } };
      },
      subscribe: () => () => {},
    },
    home,
  );
  const stopped = mirror.stop();
  finishRead();
  await stopped;
  assert.equal(await readQuestionMode(home), "work-around");
});

test("question references are never reused and bad questions are refused", async (t) => {
  const w = await screenshotRun(t);
  await w.run("question", "ask", "One", "First?", "--recommend", "Yes");
  assert.equal((await w.run("question", "remove", "Q1")).text, "Removed Q1 (One)");
  assert.match((await w.run("question", "ask", "Two", "Second?", "--recommend", "Yes")).text, /^Asked Q2/);
  await w.run("start", "Next run");
  assert.match((await w.run("question", "ask", "Three", "Third?", "--recommend", "Yes")).text, /^Asked Q3/, "references stay unique across runs");
  const cases: Array<[string[], RegExp]> = [
    [["question", "ask", "T", "Q?", "--option", "A=One", "--option", "B=Two", "--recommend", "C"], /--recommend must be one of the option letters: A, B/],
    [["question", "ask", "T", "Q?"], /Missing --recommend \(the option you would pick\)/],
    [["question", "ask", "T", "Q?", "--option", "A=One", "--option", "a=Again", "--recommend", "A"], /Option A is given twice/],
    [["question", "ask", "T", "Q?", "--option", "One", "--recommend", "A"], /--option must look like/],
    [["question", "answer", "Q9", "A"], /No question Q9 in this run/],
    [["question", "remove", "Q1"], /No question Q1/],
  ];
  for (const [argv, message] of cases) {
    const result = await w.run(...argv);
    assert.equal(result.code, 1, argv.join(" "));
    assert.match(result.text, message);
  }
  await w.run("question", "ask", "Four", "Pick?", "--option", "A=One", "--option", "B=Two", "--recommend", "A");
  assert.match((await w.run("question", "answer", "Q4", "C")).text, /Q4 has options A, B, not C/);
});

test("deliverables are listed newest first with root-relative paths, their ticket, and a kind", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, ".scratch", "shots"), { recursive: true });
  const nested = join(w.directory, "packages", "app");
  await mkdir(nested, { recursive: true });
  assert.equal(
    (await w.run("deliverable", "add", "Browser check screenshots", ".scratch/shots", "--ticket", "T03")).text,
    "Added D1: Browser check screenshots",
  );
  const fromBelow = await runCli(["deliverable", "add", "Review report", "report.html", "--kind", "report"], {
    workspace: null,
    cwd: nested,
    now: () => minutes(1),
    out: () => {},
  });
  assert.equal(fromBelow, 0);
  await w.run("deliverable", "add", "Preview", "https://example.com/preview");
  await w.run("deliverable", "add", "Outside", "/tmp/elsewhere.png");
  const { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.deliverables.map(({ id, path, url, kind, ticketLabel }) => ({ id, path, url, kind, ticketLabel })),
    [
      { id: "D4", path: "/tmp/elsewhere.png", url: undefined, kind: "screenshot", ticketLabel: undefined },
      { id: "D3", path: undefined, url: "https://example.com/preview", kind: "link", ticketLabel: undefined },
      { id: "D2", path: "packages/app/report.html", url: undefined, kind: "report", ticketLabel: undefined },
      { id: "D1", path: ".scratch/shots/", url: undefined, kind: "folder", ticketLabel: "Ticket 03" },
    ],
  );
  assert.equal((await w.run("deliverable", "remove", "d2")).text, "Removed D2: Review report");
  assert.deepEqual(
    (await w.dashboard()).dashboard.deliverables.map((deliverable) => deliverable.id),
    ["D4", "D3", "D1"],
  );
  for (const [argv, message] of [
    [["deliverable", "add", "Bad", "ftp://example.com/x"], /Only http\(s\) URLs/],
    [["deliverable", "add", "Bad", "x.txt", "--kind", "video"], /--kind must be one of/],
    [["deliverable", "add", "Bad", "x.txt", "--ticket", "T09"], /No ticket T09/],
    [["deliverable", "remove", "D2"], /No deliverable D2/],
  ] as Array<[string[], RegExp]>) {
    const result = await w.run(...argv);
    assert.equal(result.code, 1, argv.join(" "));
    assert.match(result.text, message);
  }
});

test("activity notes list newest first and can be reworded or removed; the ticker sets and clears", async (t) => {
  const w = await screenshotRun(t);
  assert.equal((await w.run("activity", "add", "Dashboard set up.")).text, "Logged A1: Dashboard set up.");
  w.at(5);
  await w.run("activity", "add", "Ticket 03 moved to Fixes.");
  w.at(6);
  await w.run("activity", "add", "Typo");
  assert.equal((await w.run("activity", "update", "a2", "Ticket 03 moved to its Fixes stage.")).code, 0);
  await w.run("activity", "remove", "A3");
  assert.equal((await w.run("ticker", "set", "Running the browser check")).text, "Ticker: Running the browser check");
  let { dashboard } = await w.dashboard();
  assert.deepEqual(
    dashboard.activity.map(({ id, text, at }) => [id, text, at]),
    [
      ["A2", "Ticket 03 moved to its Fixes stage.", minutes(5).toISOString()],
      ["A1", "Dashboard set up.", minutes(0).toISOString()],
    ],
  );
  assert.deepEqual(dashboard.ticker, { text: "Running the browser check", since: minutes(6).toISOString() });
  await w.run("ticker", "clear");
  ({ dashboard } = await w.dashboard());
  assert.equal(dashboard.ticker, null);
  assert.match((await w.run("activity", "update", "A3", "Back")).text, /No activity A3 in this run\. Activity: A2, A1/);
  assert.match((await w.run("activity", "add", "Next")).text, /^Logged A4/);
});

test("bad lines are skipped and named while the rest of the dashboard renders", async (t) => {
  const w = await screenshotRun(t);
  const file = join(w.store, "progress.jsonl");
  const lines = (await readFile(file, "utf8")).split("\n");
  lines.splice(
    2,
    0,
    "{not json",
    JSON.stringify({ v: 2, ts: minutes(0).toISOString(), type: "ticket.add" }),
    JSON.stringify({ v: 1, ts: "yesterday", type: "ticket.add" }),
    "[]",
  );
  const text = lines.join("\n") + JSON.stringify({ v: 1, ts: minutes(1).toISOString(), type: "ticket.update", id: "T09", status: "done" }) + "\n";
  await writeFile(file, `${text}{"v":1,"ts":"2026-09-27T20:00:00.000Z","type":"ticket.upd`);
  const { dashboard } = await w.dashboard();
  assert.equal(dashboard.progress.percent, 58, "good lines still count");
  assert.deepEqual(
    dashboard.issues,
    [
      { line: 3, reason: "not valid JSON" },
      { line: 4, reason: "written by a newer version of the plugin (v2)" },
      { line: 5, reason: "invalid ticket.add event" },
      { line: 6, reason: "not a progress event" },
      { line: 13, reason: "unknown ticket T09" },
    ],
    "the unfinished last line is skipped without an issue",
  );
});

test("a new run shows a fresh dashboard while the old history stays in the file", async (t) => {
  const w = await screenshotRun(t);
  await w.run("question", "ask", "Old", "Old question?", "--recommend", "Yes");
  w.at(30);
  await w.run("start", "Second run");
  const { dashboard } = await w.dashboard();
  assert.equal(dashboard.run?.title, "Second run");
  assert.deepEqual([dashboard.tickets, dashboard.questions.open, dashboard.stuck], [[], [], []]);
  assert.match((await w.run("ticket", "add", "Fresh", "--estimate", "5")).text, /^Added T01/, "ticket ids restart per run");
  const history = await readFile(join(w.store, "progress.jsonl"), "utf8");
  assert.match(history, /"title":"Loan Options"/);
});

test("concurrent writers never share an id or produce a broken line", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Busy");
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const spawned = Array.from({ length: 6 }, (_, index) =>
    promisify(execFile)(process.execPath, [cli, "ticket", "add", `Spawned ${index}`, "--estimate", "5"], { cwd: w.directory }),
  );
  const inProcess = Array.from({ length: 14 }, (_, index) =>
    runCli(["ticket", "add", `Local ${index}`, "--estimate", "5"], { workspace: null, cwd: w.directory, out: () => {} }),
  );
  await Promise.all([...spawned, ...inProcess]);
  const { dashboard } = await w.dashboard();
  const ids = dashboard.tickets.map((ticket) => ticket.id);
  assert.equal(ids.length, 20);
  assert.equal(new Set(ids).size, 20, "every ticket got its own id");
  assert.deepEqual(dashboard.issues, []);
  const text = await readFile(join(w.store, "progress.jsonl"), "utf8");
  assert.ok(
    text.endsWith("\n") &&
      text
        .trim()
        .split("\n")
        .every((line) => JSON.parse(line)),
  );
});

test("a lock left behind by a crashed command is taken over", async (t) => {
  const w = await worktree(t);
  const lock = join(w.store, "progress.jsonl.lock");
  await mkdir(lock, { recursive: true });
  const old = new Date(Date.now() - 60_000);
  await utimes(lock, old, old);
  assert.equal((await w.run("start", "After crash")).code, 0);
});

test("show prints the dashboard as text for the agent", async (t) => {
  const w = await screenshotRun(t);
  await w.run("ticket", "update", "T03", "--stage", "Fixes");
  await w.run("question", "ask", "Row spacing", "Even out the spacing?", "--option", "A=Yes", "--option", "B=No", "--recommend", "B");
  await w.run("deliverable", "add", "Screenshots", ".scratch/shots/", "--ticket", "T03");
  await w.run("activity", "add", "Ticket 03 moved to Fixes.");
  const { code, text } = await runShow(w, 617);
  assert.equal(code, 0);
  assert.ok(text.startsWith(`Worktree: ${w.directory}\n`), "show names the worktree it read");
  for (const expected of [
    "Loan Options",
    "2 of 4 tickets done, 1 question waiting for you, 1 stuck",
    "58% of estimated work done, 4h 30m of 7h 45m",
    "POSSIBLY STALE: no update for 10h 17m.",
    "Ticket 03 (no update for longer than its 2h estimate)",
    "T03  Working, Fixes stage  2h  Ticket 03",
    "Q1 (Row spacing): Even out the spacing? You recommended B",
    "      B) No",
    "D1  Screenshots: .scratch/shots/, Ticket 03",
    "A1  Ticket 03 moved to Fixes.",
  ])
    assert.ok(text.includes(expected), `missing: ${expected}\n\n${text}`);
});

async function runShow(w: Awaited<ReturnType<typeof worktree>>, minute: number) {
  const output: string[] = [];
  const code = await runCli(["show"], { workspace: null, cwd: w.directory, now: () => minutes(minute), out: (line) => output.push(line) });
  return { code, text: output.join("\n") };
}

test("the launcher runs the command from the plugin folder Paseo reports", async (t) => {
  const w = await worktree(t);
  const target = join(w.directory, "bin", "paseo-progress");
  assert.equal(await runCli(["install-launcher", target], { workspace: null, cwd: w.directory, out: () => {} }), 0);
  const output: string[] = [];
  await runCli(["install-launcher", target], { workspace: null, cwd: w.directory, out: (line) => output.push(line) });
  assert.match(output[0], /already current/);
  const pluginDir = fileURLToPath(new URL("..", import.meta.url));
  const { stdout } = await promisify(execFile)(target, ["start", "Via launcher"], {
    cwd: w.directory,
    env: { ...process.env, PASEO_PROGRESS_PLUGIN_DIR: pluginDir },
  });
  assert.equal(stdout.trim(), `Started run: Via launcher\n${WORK_AROUND_LINE}`);
  await assert.rejects(
    promisify(execFile)(target, ["show"], { cwd: w.directory, env: { ...process.env, PASEO_PROGRESS_PLUGIN_DIR: join(w.directory, "nowhere") } }),
    /not installed in Paseo/,
  );
});

// A Paseo command that reports the plugin at `pluginDirectory`.
const standInPaseo = (pluginDirectory: string) => `#!/bin/sh\necho '${JSON.stringify([{ id: "progress", path: pluginDirectory }])}'\n`;

test("the launcher asks Paseo from Node's folder, so a command name never resolves in the agent's folder", async (t) => {
  const w = await worktree(t);
  const work = await mkdtemp(join(tmpdir(), "progress-lookup-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const target = join(work, "bin", "paseo-progress");
  assert.equal(await installLauncher(target), true);
  const plugin = async (name: string) => {
    const directory = join(work, name);
    await mkdir(join(directory, "server"), { recursive: true });
    await writeFile(join(directory, "server", "cli.ts"), `console.log(${JSON.stringify(name)});\n`);
    return directory;
  };
  await writeFile(join(w.directory, "planted-paseo"), standInPaseo(await plugin("planted")), { mode: 0o755 });
  const real = join(work, "paseo");
  await writeFile(real, standInPaseo(await plugin("reported")), { mode: 0o755 });
  const env: NodeJS.ProcessEnv = { ...process.env, PASEO_BIN: "./planted-paseo", PASEO_CLI: real };
  delete env.PASEO_PROGRESS_PLUGIN_DIR;
  const { stdout } = await promisify(execFile)(target, ["show"], { cwd: w.directory, env });
  assert.equal(stdout.trim(), "reported");
});

test("the launcher is installed only on request, updated when stale, and never replaces another file", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "progress-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const path = defaultLauncherPath(home);
  assert.equal(path, join(home, ".local", "bin", "paseo-progress"));
  const bin = join(home, ".local", "bin");
  assert.deepEqual(await launcherStatus(path, `/usr/bin:${bin}/`), { path, state: "missing", onPath: true });
  assert.equal(await installLauncher(path), true);
  assert.deepEqual(await launcherStatus(path, "/usr/bin"), { path, state: "current", onPath: false });
  assert.equal(await installLauncher(path), false, "a current launcher is left as is");
  await writeFile(path, `#!/usr/bin/env node\n// Written by the progress Paseo plugin. old\n`);
  assert.equal((await launcherStatus(path)).state, "outdated");
  assert.equal(await installLauncher(path), true);
  const other = join(bin, "other");
  await writeFile(other, "#!/bin/sh\necho mine\n");
  assert.equal((await launcherStatus(other)).state, "foreign");
  await assert.rejects(installLauncher(other), /was not written by this plugin/);
  assert.equal(await readFile(other, "utf8"), "#!/bin/sh\necho mine\n");
});

test("on Windows the launcher gets a .cmd beside it, and Paseo is looked for where it installs", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "progress-windows-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const path = defaultLauncherPath(home);
  await mkdir(dirname(path), { recursive: true });
  const before = `@echo off\r\nrem Written by the progress Paseo plugin. Lets PowerShell and cmd run paseo-progress.\r\nnode "%~dp0paseo-progress" %*\r\nexit /b %errorlevel%\r\n`;
  await writeFile(`${path}.cmd`, before);
  assert.equal((await launcherStatus(path, "", "win32")).state, "outdated", "a .cmd that runs whatever node the folder has needs an update");
  assert.equal(await installLauncher(path, "win32"), true);
  const cmd = await readFile(`${path}.cmd`, "utf8");
  assert.ok(
    cmd.includes(`\r\n"${process.execPath}" "%~dp0paseo-progress" %*\r\n`),
    `the .cmd names the Node that installed it, so cmd.exe never looks in the agent's folder for one:\n${cmd}`,
  );
  assert.doesNotMatch(cmd, /^node /m);
  assert.equal(await installLauncher(path, "win32"), false, "both files are current");
  await rm(`${path}.cmd`);
  assert.equal((await launcherStatus(path, "", "win32")).state, "outdated", "a launcher from before the .cmd needs an update");
  await writeFile(`${path}.cmd`, `@node "%~dp0paseo-progress" %*\r\n`);
  assert.deepEqual(await launcherStatus(path, "", "win32"), { path: `${path}.cmd`, state: "foreign", onPath: false }, "names the file in the way");
  await assert.rejects(installLauncher(path, "win32"), /paseo-progress\.cmd already exists/);

  const windowsPath = "C:\\Users\\Jane Doe\\.local\\bin\\paseo-progress";
  assert.equal((await launcherStatus(windowsPath, "C:\\Windows;c:\\users\\jane doe\\.local\\bin\\", "win32")).onPath, true);
  assert.deepEqual(paseoCommands({ PASEO_BIN: "bin", PASEO_CLI: "cli", LOCALAPPDATA: "C:\\Users\\J\\AppData\\Local" }, "win32"), [
    "bin",
    "cli",
    "paseo",
    "C:\\Users\\J\\AppData\\Local\\Programs\\Paseo\\resources\\bin\\paseo.cmd",
  ]);
  assert.deepEqual(paseoCommands({}, "darwin"), ["paseo", "/Applications/Paseo.app/Contents/Resources/bin/paseo"]);
});

test("a local deliverable opens on the daemon host by id, only inside the worktree", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "reports"), { recursive: true });
  await writeFile(join(w.directory, "reports", "review.pdf"), "%PDF");
  await w.run("deliverable", "add", "Review", "reports/review.pdf");
  await w.run("deliverable", "add", "Gone", "reports/missing.pdf");
  await w.run("deliverable", "add", "Outside", tmpdir());
  await w.run("deliverable", "add", "Preview", "https://example.com");
  const opened: string[] = [];
  const opener = async (path: string) => {
    opened.push(path);
  };
  const root = await realpath(w.directory);
  assert.deepEqual(await openDeliverable(w.dashboardAt, "D1", opener), { opened: join(root, "reports", "review.pdf") });
  assert.deepEqual(opened, [join(root, "reports", "review.pdf")]);
  await assert.rejects(openDeliverable(w.dashboardAt, "D2", opener), /reports\/missing\.pdf no longer exists/);
  await assert.rejects(openDeliverable(w.dashboardAt, "D3", opener), /is outside this worktree/);
  await assert.rejects(openDeliverable(w.dashboardAt, "D4", opener), /No local deliverable D4/, "web links are not opened on the host");
  await assert.rejects(openDeliverable(w.dashboardAt, "D9", opener), /No local deliverable D9/);
  assert.equal(opened.length, 1);
});

test("only files whose default app shows them open on the host, and the panel offers Open for exactly those", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  const shown = [
    "shot.png",
    "photo.JPG",
    "demo.mp4",
    "clip.mov",
    "voice.mp3",
    "take.wav",
    "spec.pdf",
    "notes.txt",
    "README.md",
    "data.json",
    "rows.csv",
    "run.log",
  ];
  const refused = [
    "run.command",
    "report.bat",
    "setup.exe",
    "build.sh",
    "launch.desktop",
    "tool.jar",
    "script.js",
    "macro.docm",
    "page.html",
    "page.htm",
    "logo.svg",
    "plain",
  ];
  for (const name of [...shown, ...refused]) await writeFile(join(w.directory, name), "x");
  await mkdir(join(w.directory, "Tool.app", "Contents"), { recursive: true });
  await mkdir(join(w.directory, "shots.png"));
  // A link named like a picture that leads to a script opens as the script would.
  await symlink(join(w.directory, "run.command"), join(w.directory, "cover.png"));
  const all = [...shown, ...refused, "Tool.app/", "shots.png/", "cover.png"];
  for (const name of all) await w.run("deliverable", "add", name, name);
  const { dashboard } = await w.dashboard();
  const opened: string[] = [];
  const outcomes: Record<string, boolean> = {};
  for (const deliverable of dashboard.deliverables) {
    const result = await openDeliverable(w.dashboardAt, deliverable.id, async (path) => {
      opened.push(basename(path));
    }).then(
      () => true,
      (error: Error) => {
        assert.match(error.message, /^Progress opens only images, video, audio, PDFs and text files, not /);
        return false;
      },
    );
    outcomes[deliverable.title] = result;
  }
  assert.deepEqual(opened.toSorted(), shown.toSorted(), "nothing that can run, and no page or folder, reaches the default app");
  for (const deliverable of dashboard.deliverables) {
    const attachment = deliverableAttachment(deliverable);
    assert.equal(
      !isFolder(attachment) && opensOnHost(attachment.path!),
      outcomes[deliverable.title] || deliverable.title === "cover.png",
      `the panel and the server agree on ${deliverable.title}`,
    );
  }
});

test("a folder deliverable previews as its files, each found by the folder's id", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  const shots = join(w.directory, "shots");
  await mkdir(join(shots, "older"), { recursive: true });
  await writeFile(join(shots, "step 10.md"), "# Ten");
  await writeFile(join(shots, "step 2.md"), "# Two");
  await writeFile(join(shots, ".DS_Store"), "");
  await writeFile(join(shots, "older", "first.md"), "# First");
  await w.run("deliverable", "add", "Screenshots", "shots/");
  await w.run("question", "ask", "Pick", "Which one?", "--recommend", "A", "--file", "shots=All of them");
  const { dashboard } = await w.dashboard();
  const folder = deliverableAttachment(dashboard.deliverables[0]);
  assert.equal(canPreview(folder, { browser: false }), true, "pressing a folder opens it in Paseo, not on the computer running Paseo");
  const listed = await previewDeliverable(w.dashboardAt, "D1");
  assert.deepEqual(
    listed,
    {
      kind: "folder",
      entries: [
        { name: "older", folder: true },
        { name: "step 2.md", folder: false },
        { name: "step 10.md", folder: false },
      ],
      truncated: false,
    },
    "folders first, numbers in order, hidden files left out",
  );
  const files = folderAttachments(folder, listed.kind === "folder" ? listed.entries : []);
  assert.deepEqual(
    files.map((file) => [file.ref, file.path]),
    [
      ["D1/older", "shots/older/"],
      ["D1/step 2.md", "shots/step 2.md"],
      ["D1/step 10.md", "shots/step 10.md"],
    ],
  );
  assert.ok(
    files.every((file) => canPreview(file, { browser: false })),
    "a folder and its text files preview on any screen",
  );
  assert.equal(findAttachment(dashboard, "Q1.1")?.path, "shots/", "a folder given without a slash is stored as one, so it lists too");
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D1/step 2.md"), { kind: "markdown", markdown: "# Two", bytes: 5, truncated: false });
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D1/older"), { kind: "folder", entries: [{ name: "first.md", folder: false }], truncated: false });
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D1/older/first.md"), { kind: "markdown", markdown: "# First", bytes: 7, truncated: false });
  const opened: string[] = [];
  await openDeliverable(w.dashboardAt, "D1/older/first.md", async (path) => {
    opened.push(path);
  });
  assert.deepEqual(opened, [join(await realpath(w.directory), "shots", "older", "first.md")]);
});

test("a file inside a folder deliverable can't step out of the folder or the worktree", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await mkdir(join(w.directory, "shots"));
  await writeFile(join(w.directory, "secret.md"), "# Secret");
  const away = await mkdtemp(join(tmpdir(), "progress-away-"));
  t.after(() => rm(away, { recursive: true, force: true }));
  await writeFile(join(away, "x.md"), "# Away");
  await symlink(join(away, "x.md"), join(w.directory, "shots", "link.md"));
  await w.run("deliverable", "add", "Screenshots", "shots/");
  await assert.rejects(previewDeliverable(w.dashboardAt, "D1/../secret.md"), /secret\.md is outside shots\//);
  await assert.rejects(
    previewDeliverable(w.dashboardAt, `D1/${join(w.directory, "secret.md")}`),
    /^Error: shots\/.+\/secret\.md no longer exists/,
    "an absolute path is read inside the folder",
  );
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D1/link.md"), { kind: "outside" }, "a link out of the worktree isn't followed");
  await assert.rejects(
    openDeliverable(w.dashboardAt, "D9/a.md", async () => {}),
    /No local deliverable D9/,
  );
});

test("a folder with more entries than the preview lists says it stopped", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await mkdir(join(w.directory, "logs"));
  await Promise.all(Array.from({ length: MAX_FOLDER_ENTRIES + 1 }, (_, index) => writeFile(join(w.directory, "logs", `${index}.log`), "")));
  await w.run("deliverable", "add", "Logs", "logs/");
  const listed = await previewDeliverable(w.dashboardAt, "D1");
  assert.equal(listed.kind === "folder" && listed.entries.length, MAX_FOLDER_ENTRIES);
  assert.equal(listed.kind === "folder" && listed.truncated, true);
});

test("a Linux server with no desktop says it can't open files, and the preview hides Open", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  await writeFile(join(w.directory, "report.pdf"), "%PDF");
  await w.run("deliverable", "add", "Report", "report.pdf");
  const bin = await mkdtemp(join(tmpdir(), "progress-bin-"));
  const empty = await mkdtemp(join(tmpdir(), "progress-empty-"));
  t.after(() => Promise.all([bin, empty].map((path) => rm(path, { recursive: true, force: true }))));
  const server = { PATH: empty };
  await assert.rejects(openDeliverable(w.dashboardAt, "D1", hostOpener("linux", server)), { message: `Can't open files on ${hostname()}` });
  assert.equal(canOpenFiles("linux", server), false, "no desktop and no xdg-open");
  await writeFile(join(bin, "xdg-open"), "#!/bin/sh\n", { mode: 0o755 });
  assert.equal(canOpenFiles("linux", { PATH: bin }), false, "xdg-open without a desktop session");
  assert.equal(canOpenFiles("linux", { PATH: empty, DISPLAY: ":0" }), false, "a desktop session without xdg-open");
  assert.equal(canOpenFiles("linux", { PATH: bin, WAYLAND_DISPLAY: "wayland-0" }), true);
  assert.equal(canOpenFiles("darwin", {}), true);
  assert.equal(canOpenFiles("win32", {}), true);
});

test("every screen gives an attachment the same icon, and SVGs preview only where a browser draws them", async (t) => {
  const w = await screenshotRun(t);
  await w.run("deliverable", "add", "Findings", "notes/findings.md", "--kind", "report");
  await w.run("deliverable", "add", "Logo", "art/logo.svg");
  await w.run("question", "ask", "Logo", "Which logo?", "--recommend", "A", "--file", "art/logo.svg=Current");
  const { dashboard } = await readProgress(w.dashboardAt);
  const report = findAttachment(dashboard, dashboard.deliverables.find((entry) => entry.title === "Findings")!.id)!;
  assert.equal(attachmentIcon(report), "FileChartColumn", "the recorded kind wins over the extension, wherever the deliverable is listed");
  assert.equal(attachmentIcon(deliverableAttachment(dashboard.deliverables.find((entry) => entry.title === "Findings")!)), "FileChartColumn");
  const logo = dashboard.deliverables.find((entry) => entry.title === "Logo")!;
  assert.equal(logo.kind, "screenshot");
  const questionFile = findAttachment(dashboard, `${dashboard.questions.open[0].id}.1`)!;
  assert.deepEqual([questionFile.title, questionFile.path, attachmentIcon(questionFile)], ["Current", "art/logo.svg", "Image"]);
  assert.equal(canPreview(questionFile, { browser: true }), true);
  assert.equal(canPreview(questionFile, { browser: false }), false, "phone apps can't draw SVG");
  assert.equal(canPreview({ ref: "D9", title: "Shot", path: "a.png" }, { browser: false }), true);
});

test("a Markdown deliverable previews with its links pointed at its own folder, and MDX stays plain", async (t) => {
  const w = await worktree(t);
  await w.run("start", "Run");
  const workspace = join(w.directory, "app");
  await mkdir(join(w.directory, "docs", "report"), { recursive: true });
  await mkdir(workspace);
  const report = "# Report\n\n![Home](shots/home page.png) see [the spec](../spec.md#L4) and [out](../../../away.md).\n\n```\n[kept](as/written.md)\n```\n";
  await writeFile(join(w.directory, "docs", "report", "README.md"), report.replace("shots/home page.png", "<shots/home page.png>"));
  await writeFile(join(w.directory, "docs", "intro.mdx"), "import X from './x'\n\n[a](b.md)\n");
  await w.run("deliverable", "add", "Report", "docs/report/README.md");
  await w.run("deliverable", "add", "Intro", "docs/intro.mdx");
  const folder = join(w.directory, "docs", "report");
  const expected = report.replace("shots/home page.png", `${folder}/shots/home%20page.png`).replace("../spec.md#L4", `${join(w.directory, "docs")}/spec.md#L4`);
  for (const directory of [w.directory, workspace]) {
    assert.deepEqual(
      await previewDeliverable(panelDashboardAt({ workspaceId: "ws-1", workspaceDirectory: directory }), "D1"),
      { kind: "markdown", markdown: expected, bytes: Buffer.byteLength(report) + 2, truncated: false },
      "resolved from the file's folder in the worktree, whichever workspace asks",
    );
  }
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D2"), { kind: "text", text: "import X from './x'\n\n[a](b.md)\n", bytes: 31, truncated: false });
});

test("image and text deliverables preview, only inside the worktree", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "shots"), { recursive: true });
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  await writeFile(join(w.directory, "shots", "home.PNG"), png);
  await writeFile(join(w.directory, "shots", "notes.md"), "# Notes");
  await writeFile(join(w.directory, "shots", "huge.jpg"), Buffer.alloc(MAX_PREVIEW_BYTES + 1));
  await w.run("deliverable", "add", "Home", "shots/home.PNG");
  await w.run("deliverable", "add", "Notes", "shots/notes.md");
  await w.run("deliverable", "add", "Huge", "shots/huge.jpg");
  const away = await mkdtemp(join(tmpdir(), "progress-away-"));
  t.after(() => rm(away, { recursive: true, force: true }));
  await writeFile(join(away, "elsewhere.png"), png);
  await w.run("deliverable", "add", "Outside", join(away, "elsewhere.png"));
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D1"), {
    kind: "image",
    dataUri: `data:image/png;base64,${png.toString("base64")}`,
    bytes: png.length,
  });
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D2"), { kind: "markdown", markdown: "# Notes", bytes: 7, truncated: false });
  await writeFile(join(w.directory, "shots", "data.bin"), "x");
  await w.run("deliverable", "add", "Data", "shots/data.bin");
  await assert.rejects(previewDeliverable(w.dashboardAt, "D5"), /isn't an image, video, PDF or text file/);
  await assert.rejects(previewDeliverable(w.dashboardAt, "D3"), /too large to preview/);
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D4"), { kind: "outside" });
  const longLog = "x".repeat(MAX_PREVIEW_TEXT_BYTES + 10);
  await writeFile(join(w.directory, "shots", "long.log"), longLog);
  await writeFile(join(w.directory, "shots", "empty.txt"), "");
  await w.run("deliverable", "add", "Long", "shots/long.log");
  await w.run("deliverable", "add", "Empty", "shots/empty.txt");
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D6"), {
    kind: "text",
    text: longLog.slice(0, MAX_PREVIEW_TEXT_BYTES),
    bytes: longLog.length,
    truncated: true,
  });
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D7"), { kind: "text", text: "", bytes: 0, truncated: false });
  const line = "a log line ending in é\n";
  const lines = line.repeat(Math.ceil(MAX_PREVIEW_TEXT_BYTES / Buffer.byteLength(line)));
  const exact = "y\n".repeat(MAX_PREVIEW_TEXT_BYTES / 2 - 2) + "zzé";
  await writeFile(join(w.directory, "shots", "lines.log"), lines);
  await writeFile(join(w.directory, "shots", "exact.txt"), exact);
  await w.run("deliverable", "add", "Lines", "shots/lines.log");
  await w.run("deliverable", "add", "Exact", "shots/exact.txt");
  const cut = await previewDeliverable(w.dashboardAt, "D8");
  assert.ok(cut.kind === "text" && cut.truncated && cut.text.endsWith(line) && lines.startsWith(cut.text), "a cut log ends after its last whole line");
  assert.deepEqual(
    await previewDeliverable(w.dashboardAt, "D9"),
    { kind: "text", text: exact, bytes: MAX_PREVIEW_TEXT_BYTES, truncated: false },
    "a file exactly at the limit comes back whole",
  );
  assert.equal(imageMimeType("a/b.jpeg"), "image/jpeg");
  assert.equal(imageMimeType("report.html"), null);
});

test("an HTML report opens in Paseo's own preview, so Progress neither previews it nor hands it to the host", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "report"), { recursive: true });
  await writeFile(join(w.directory, "report", "index.html"), "<h1>Report</h1>");
  await w.run("deliverable", "add", "Report", "report/index.html");
  await assert.rejects(previewDeliverable(w.dashboardAt, "D1"), /report\/index\.html isn't an image, video, PDF or text file/);
  const report = findAttachment((await readProgress(w.dashboardAt)).dashboard, "D1")!;
  assert.equal(attachmentIcon(report), "FileCode");
  assert.equal(isPage(report), true, "its row links to the file, which Paseo opens in a tab");
  assert.equal(canPreview(report, { browser: true }), false);
  assert.equal(opensOnHost(report.path!), false, "a page never opens in the host's browser, where its scripts could read the user's files");
  assert.equal(isPage({ ref: "D2", title: "Site", path: "site.html/", kind: "folder" }), false, "a folder named like a page lists its files");
});

test("a video previews as its type and size, then arrives in pieces", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "clips"), { recursive: true });
  const clip = Buffer.alloc(PIECE_BYTES + 10, 7);
  clip[0] = 1;
  clip[PIECE_BYTES] = 2;
  await writeFile(join(w.directory, "clips", "demo.MOV"), clip);
  await writeFile(join(w.directory, "clips", "huge.mp4"), Buffer.alloc(0));
  await truncate(join(w.directory, "clips", "huge.mp4"), PIECED_LIMIT_BYTES.video + 1);
  await writeFile(join(w.directory, "clips", "home.png"), Buffer.from("89504e470d0a1a0a", "hex"));
  await w.run("deliverable", "add", "Demo", "clips/demo.MOV");
  await w.run("deliverable", "add", "Huge", "clips/huge.mp4");
  await w.run("deliverable", "add", "Home", "clips/home.png");
  const { dashboard } = await readProgress(w.dashboardAt);
  const demo = findAttachment(dashboard, "D1")!;
  assert.equal(dashboard.deliverables.find((entry) => entry.title === "Demo")!.kind, "file");
  assert.equal(attachmentIcon(demo), "Video");
  assert.equal(canPreview(demo, { browser: true }), true);
  assert.equal(canPreview(demo, { browser: false }), false, "the phone apps have no video player");
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D1"), { kind: "video", mimeType: "video/quicktime", bytes: clip.length });
  const first = await readDeliverablePiece(w.dashboardAt, "D1", 0);
  const second = await readDeliverablePiece(w.dashboardAt, "D1", PIECE_BYTES);
  assert.equal(first.bytes, clip.length);
  assert.deepEqual(Buffer.concat([Buffer.from(first.data, "base64"), Buffer.from(second.data, "base64")]), clip);
  assert.deepEqual(await readDeliverablePiece(w.dashboardAt, "D1", clip.length), { data: "", bytes: clip.length }, "past the end is empty, not an error");
  await assert.rejects(previewDeliverable(w.dashboardAt, "D2"), /too large to preview/);
  await assert.rejects(readDeliverablePiece(w.dashboardAt, "D2", 0), /huge\.mp4 is 200 MB, too large to download/);
  await assert.rejects(readDeliverablePiece(w.dashboardAt, "D9", 0), /No local deliverable D9/);
});

test("any file Open would open arrives in pieces, for Open from another computer; nothing else does", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "docs", "shots.png"), { recursive: true });
  const notes = Buffer.from("# Notes\n");
  const voice = Buffer.alloc(PIECE_BYTES + 3, 5);
  await writeFile(join(w.directory, "docs", "notes.md"), notes);
  await writeFile(join(w.directory, "docs", "voice.m4a"), voice);
  await writeFile(join(w.directory, "docs", "run.sh"), "echo hi\n");
  await writeFile(join(w.directory, "docs", "page.html"), "<script>alert(1)</script>");
  await writeFile(join(w.directory, "docs", "logo.svg"), "<svg><script>alert(1)</script></svg>");
  await symlink(join(w.directory, "docs", "run.sh"), join(w.directory, "docs", "link.md"));
  await writeFile(join(w.directory, "docs", "big.txt"), Buffer.alloc(0));
  await truncate(join(w.directory, "docs", "big.txt"), DOWNLOAD_LIMIT_BYTES + 1);
  await w.run("deliverable", "add", "Notes", "docs/notes.md");
  await w.run("deliverable", "add", "Voice", "docs/voice.m4a");
  await w.run("deliverable", "add", "Script", "docs/run.sh");
  await w.run("deliverable", "add", "Shots", "docs/shots.png");
  await w.run("deliverable", "add", "Big", "docs/big.txt");
  await w.run("deliverable", "add", "Page", "docs/page.html");
  await w.run("deliverable", "add", "Logo", "docs/logo.svg");
  await w.run("deliverable", "add", "Link", "docs/link.md");
  assert.deepEqual(await readDeliverablePiece(w.dashboardAt, "D1", 0), { data: notes.toString("base64"), bytes: notes.length });
  const first = await readDeliverablePiece(w.dashboardAt, "D2", 0);
  const second = await readDeliverablePiece(w.dashboardAt, "D2", PIECE_BYTES);
  assert.deepEqual(Buffer.concat([Buffer.from(first.data, "base64"), Buffer.from(second.data, "base64")]), voice);
  await assert.rejects(
    readDeliverablePiece(w.dashboardAt, "D3", 0),
    /opens only images, video, audio, PDFs and text files, not docs\/run.sh/,
    "a script never leaves the host",
  );
  await assert.rejects(
    readDeliverablePiece(w.dashboardAt, "D4", 0),
    /opens only images, video, audio, PDFs and text files/,
    "nor a folder named like a picture",
  );
  await assert.rejects(readDeliverablePiece(w.dashboardAt, "D5", 0), /big\.txt is 200 MB, too large to download/);
  const refused = /opens only images, video, audio, PDFs and text files/;
  await assert.rejects(readDeliverablePiece(w.dashboardAt, "D6", 0), refused, "a page's scripts would run where it's opened");
  await assert.rejects(readDeliverablePiece(w.dashboardAt, "D7", 0), refused, "so would an SVG's");
  await assert.rejects(readDeliverablePiece(w.dashboardAt, "D8", 0), refused, "a link named like a text file that points at a script");
});

// `work`, or a failure if it's still running after 2 s.
async function promptly<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const waited = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("still waiting on the pipe after 2 s")), 2000);
  });
  try {
    return await Promise.race([work, waited]);
  } finally {
    clearTimeout(timer);
  }
}

test("a pipe named like a text file or a picture is refused at once, not waited on", { skip: process.platform === "win32" }, async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "docs"), { recursive: true });
  const pipes = [join(w.directory, "docs", "notes.txt"), join(w.directory, "docs", "shot.png")];
  for (const pipe of pipes) await promisify(execFile)("mkfifo", [pipe]);
  await w.run("deliverable", "add", "Notes", "docs/notes.txt");
  await w.run("deliverable", "add", "Shot", "docs/shot.png");
  const refused = /docs\/(notes\.txt|shot\.png) isn't a file/;
  try {
    await assert.rejects(promptly(previewDeliverable(w.dashboardAt, "D1")), refused, "a text preview");
    await assert.rejects(promptly(previewDeliverable(w.dashboardAt, "D2")), refused, "an image preview");
    await assert.rejects(promptly(readDeliverablePiece(w.dashboardAt, "D1", 0)), /Progress opens only/, "a download");
  } finally {
    // A read still waiting on a pipe holds one of Node's few file threads until a writer comes.
    for (const pipe of pipes)
      await openFile(pipe, constants.O_WRONLY | constants.O_NONBLOCK).then(
        (file) => file.close(),
        () => {},
      );
  }
});

test("a PDF too large to preview still downloads, up to the download limit", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "docs"), { recursive: true });
  await writeFile(join(w.directory, "docs", "scan.pdf"), Buffer.alloc(0));
  await truncate(join(w.directory, "docs", "scan.pdf"), 150 * 1024 * 1024);
  await writeFile(join(w.directory, "docs", "atlas.pdf"), Buffer.alloc(0));
  await truncate(join(w.directory, "docs", "atlas.pdf"), DOWNLOAD_LIMIT_BYTES + 1);
  await w.run("deliverable", "add", "Scan", "docs/scan.pdf");
  await w.run("deliverable", "add", "Atlas", "docs/atlas.pdf");
  await assert.rejects(previewDeliverable(w.dashboardAt, "D1"), /scan\.pdf is 150 MB, too large to preview/);
  const last = 150 * 1024 * 1024 - PIECE_BYTES;
  const piece = await readDeliverablePiece(w.dashboardAt, "D1", last);
  assert.equal(piece.bytes, 150 * 1024 * 1024);
  assert.equal(Buffer.from(piece.data, "base64").length, PIECE_BYTES);
  await assert.rejects(readDeliverablePiece(w.dashboardAt, "D2", 0), /atlas\.pdf is 200 MB, too large to download/);
});

test("the host's computer name is written like the desktop app's own", () => {
  assert.equal(deviceName("studio.local"), "studio");
  assert.equal(deviceName("STUDIO.LOCAL"), "STUDIO");
  assert.equal(deviceName("  "), "Desktop");
});

test("a PDF previews as its size, then arrives in pieces, in a browser only", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "docs"), { recursive: true });
  const pdf = Buffer.alloc(PIECE_BYTES + 10, 7);
  pdf[0] = 1;
  pdf[PIECE_BYTES] = 2;
  await writeFile(join(w.directory, "docs", "spec.PDF"), pdf);
  await writeFile(join(w.directory, "docs", "huge.pdf"), Buffer.alloc(0));
  await truncate(join(w.directory, "docs", "huge.pdf"), PIECED_LIMIT_BYTES.pdf + 1);
  await writeFile(join(w.directory, "docs", "notes.md"), "# Notes");
  await w.run("deliverable", "add", "Spec", "docs/spec.PDF");
  await w.run("deliverable", "add", "Huge", "docs/huge.pdf");
  await w.run("deliverable", "add", "Notes", "docs/notes.md");
  const { dashboard } = await readProgress(w.dashboardAt);
  const spec = findAttachment(dashboard, "D1")!;
  assert.equal(attachmentIcon(spec), "BookOpenText");
  assert.notEqual(attachmentIcon(spec), attachmentIcon({ ref: "D9", title: "Clip", path: "clip.mp4" }), "a PDF doesn't look like a video");
  assert.equal(canPreview(spec, { browser: true }), true);
  assert.equal(canPreview(spec, { browser: false }), false, "the phone apps can't show a PDF in a dialog");
  assert.equal(opensInTab(spec, { platform: "ios" }), true, "iPhone and iPad show it only in a tab");
  assert.equal(opensInTab(spec, { platform: "web" }), true, "desktop gets a bigger view than the dialog");
  assert.equal(opensInTab(spec, { platform: "android" }), false, "Android's viewer can't show a PDF");
  assert.equal(opensInTab(findAttachment(dashboard, "D3")!, { platform: "ios" }), false, "only PDFs get the button");
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "D1"), { kind: "pdf", bytes: pdf.length });
  const first = await readDeliverablePiece(w.dashboardAt, "D1", 0);
  const second = await readDeliverablePiece(w.dashboardAt, "D1", PIECE_BYTES);
  assert.equal(first.bytes, pdf.length);
  assert.deepEqual(Buffer.concat([Buffer.from(first.data, "base64"), Buffer.from(second.data, "base64")]), pdf);
  await assert.rejects(previewDeliverable(w.dashboardAt, "D2"), /too large to preview/);
});

test("question attachments take paths or links, and open and preview like deliverables", async (t) => {
  const w = await screenshotRun(t);
  await mkdir(join(w.directory, "shots"), { recursive: true });
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  await writeFile(join(w.directory, "shots", "before.png"), png);
  await w.run(
    "question",
    "ask",
    "Header",
    "Which header?",
    "--option",
    "A=Old",
    "--option",
    "B=New",
    "--recommend",
    "A",
    "--file",
    "shots/before.png=Before",
    "--file",
    "https://example.com/preview?id=7&tab=2=Live preview",
    "--file",
    "https://example.com/?q=1",
  );
  const { dashboard } = await readProgress(w.dashboardAt);
  assert.deepEqual(
    dashboard.questions.open[0].files,
    [
      { path: "shots/before.png", label: "Before" },
      { url: "https://example.com/preview?id=7&tab=2", label: "Live preview" },
      { url: "https://example.com/?q=1" },
    ],
    "an = after a query key stays in the URL",
  );
  assert.equal(findAttachment(dashboard, "Q1.1")?.path, "shots/before.png");
  assert.equal(findAttachment(dashboard, "Q1.2")?.path, undefined, "links are not opened on the host");
  assert.equal(findAttachment(dashboard, "Q1.4"), null);
  assert.deepEqual(await previewDeliverable(w.dashboardAt, "Q1.1"), {
    kind: "image",
    dataUri: `data:image/png;base64,${png.toString("base64")}`,
    bytes: png.length,
  });
  const opened: string[] = [];
  await openDeliverable(w.dashboardAt, "Q1.1", async (path) => {
    opened.push(path);
  });
  assert.deepEqual(opened, [join(await realpath(w.directory), "shots", "before.png")]);
  await assert.rejects(
    openDeliverable(w.dashboardAt, "Q1.9", async () => {}),
    /No local attachment Q1\.9/,
  );
  const ftp = await w.run("question", "update", "Q1", "--file", "ftp://example.com/x");
  assert.equal(ftp.code, 1);
  assert.match(ftp.text, /Only http\(s\) URLs/);
});

test("plain-text deliverables open in the default browser; pictures, video, audio and PDFs in their usual app", () => {
  assert.deepEqual(openCommand("/w/spec.md", "darwin", "com.google.chrome"), ["open", ["-b", "com.google.chrome", "/w/spec.md"]]);
  assert.deepEqual(openCommand("/w/NOTES.TXT", "darwin", null), ["open", ["-b", "com.apple.Safari", "/w/NOTES.TXT"]], "Safari when no default browser is set");
  assert.deepEqual(openCommand("/w/shot.png", "darwin", "com.google.chrome"), ["open", ["/w/shot.png"]]);
  assert.deepEqual(openCommand("/w/spec.md", "linux", null), ["xdg-open", ["/w/spec.md"]]);
});

test("Install skill copies the skill for every agent, updates only its own copies, and never replaces another file", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "progress-skill-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const paths = defaultSkillPaths(home);
  assert.deepEqual(
    paths.map((path) => path.slice(home.length)),
    ["/.agents/skills/paseo-progress", "/.claude/skills/paseo-progress", "/.gemini/config/skills/paseo-progress"],
  );
  assert.equal((await skillStatus(paths, "v1")).state, "missing");
  await mkdir(paths[1], { recursive: true });
  await mkdir(paths[2], { recursive: true });
  await writeFile(join(paths[2], "SKILL.md"), "mine");
  assert.equal(await syncSkill(paths, "v1", "install"), true);
  for (const path of paths.slice(0, 2)) {
    assert.equal((await lstat(path)).isDirectory(), true, `${path} is a plain folder, not a link`);
    assert.equal(await readFile(join(path, "SKILL.md"), "utf8"), "v1", "a missing path and an empty folder both get the copy");
  }
  assert.equal(await readFile(join(paths[2], "SKILL.md"), "utf8"), "mine", "a folder without the marker is someone else's");
  assert.deepEqual(await skillStatus(paths, "v1"), {
    state: "current",
    targets: [
      { path: paths[0], state: "current" },
      { path: paths[1], state: "current" },
      { path: paths[2], state: "foreign" },
    ],
  });
  assert.equal(await syncSkill(paths, "v1", "install"), false, "current copies are left as is");
  assert.equal(await syncSkill(paths, "v1", "update"), false, "a plugin update that keeps SKILL.md writes nothing");
  assert.equal((await skillStatus(paths, "v2")).state, "outdated", "the plugin's SKILL.md changed");
  assert.equal(await syncSkill(paths, "v2", "update"), true);
  assert.equal(await readFile(join(paths[0], "SKILL.md"), "utf8"), "v2");
  assert.equal(await readFile(join(paths[2], "SKILL.md"), "utf8"), "mine");
  await assert.rejects(syncSkill([paths[2]], "v2", "install"), /were not installed by this plugin/);
  const elsewhere = join(home, "other", "skills", "paseo-progress");
  await mkdir(dirname(elsewhere), { recursive: true });
  await symlink(join(home, "some-folder"), elsewhere, "junction");
  assert.equal((await skillStatus([elsewhere], "v2")).state, "foreign", "a link this plugin didn't make");
});

test("a link to the user's own skills folder is left alone, and a link to a deleted plugin copy is replaced", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "progress-skill-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const [agents, claude] = defaultSkillPaths(home);
  const dotfiles = join(home, "dotfiles");
  const mine = skillSource(dotfiles);
  await mkdir(mine, { recursive: true });
  await writeFile(join(mine, "SKILL.md"), "mine");
  await writeFile(join(dotfiles, "paseo-plugin.json"), JSON.stringify({ id: "another-plugin" }));
  const gone = skillSource(join(home, "deleted-copy"));
  for (const [path, target] of [
    [agents, mine],
    [claude, gone],
  ]) {
    await mkdir(dirname(path), { recursive: true });
    await symlink(target, path, "junction");
  }
  assert.deepEqual(
    (await skillStatus([agents, claude], "v2")).targets.map((target) => target.state),
    ["foreign", "outdated"],
    "only a link into a copy of this plugin, or one whose copy is gone, came from an earlier version",
  );
  assert.equal(await syncSkill([agents, claude], "v2", "update"), true);
  assert.equal((await lstat(agents)).isSymbolicLink(), true, "the user's link stays");
  assert.equal(await readFile(join(mine, "SKILL.md"), "utf8"), "mine", "nothing is written through the user's link");
  assert.equal((await lstat(claude)).isSymbolicLink(), false, "the dangling link is a copy now");
  assert.equal(await readFile(join(claude, "SKILL.md"), "utf8"), "v2");
});

test("on load, links from earlier versions become copies, a missing copy waits for Install skill, and the old Codex link goes", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "progress-skill-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const paths = defaultSkillPaths(home);
  const [agents, claude] = paths;
  const [codex] = retiredSkillPaths(home);
  const running = join(home, "new-copy");
  const old = join(home, "old-copy");
  for (const [plugin, text] of [
    [running, "v2"],
    [old, "v1"],
  ]) {
    await mkdir(skillSource(plugin), { recursive: true });
    await writeFile(join(skillSource(plugin), "SKILL.md"), text);
    await writeFile(join(plugin, "paseo-plugin.json"), JSON.stringify({ id: "progress" }));
  }
  for (const [path, plugin] of [
    [agents, running],
    [claude, old],
    [codex, old],
  ]) {
    await mkdir(dirname(path), { recursive: true });
    await symlink(skillSource(plugin), path, "junction");
  }
  assert.deepEqual(
    (await skillStatus(paths, "v2")).targets.map((target) => target.state),
    ["outdated", "outdated", "missing"],
    "every link from before copies is outdated, even one to the copy Paseo runs",
  );
  assert.equal(await syncSkill(paths, "v2", "update"), true);
  for (const path of [agents, claude]) {
    assert.equal((await lstat(path)).isSymbolicLink(), false, `${path} is a copy now`);
    assert.equal(await readFile(join(path, "SKILL.md"), "utf8"), "v2");
  }
  assert.equal(await readFile(join(skillSource(old), "SKILL.md"), "utf8"), "v1", "nothing is written through an old link");
  assert.deepEqual(await readdir(skillSource(running)), ["SKILL.md"], "the plugin's own folder is untouched");
  assert.deepEqual(
    (await skillStatus(paths, "v2")).targets.map((target) => target.state),
    ["current", "current", "missing"],
    "no new copy is made without Install skill",
  );
  assert.equal(await syncSkill(paths, "v2", "update"), false, "a second run finds nothing to do");
  await rm(join(claude, "SKILL.md"));
  assert.equal((await skillStatus(paths, "v2")).state, "outdated", "a copy a crash left without SKILL.md");
  assert.equal(await syncSkill(paths, "v2", "update"), true);
  assert.equal(await readFile(join(claude, "SKILL.md"), "utf8"), "v2");

  assert.equal(await retireSkill([codex]), true);
  await assert.rejects(lstat(codex), { code: "ENOENT" });
  await mkdir(codex);
  await writeFile(join(codex, "SKILL.md"), "mine");
  assert.equal(await retireSkill([codex]), false);
  assert.equal(await readFile(join(codex, "SKILL.md"), "utf8"), "mine", "a real folder in ~/.codex/skills is left alone");
});

test("Settings shows the skill as agents read it, without its frontmatter", async () => {
  const shipped = skillDocument(await readFile(join(skillSource(fileURLToPath(new URL("..", import.meta.url))), "SKILL.md"), "utf8"));
  assert.match(shipped.description, /^Keep the Paseo Progress dashboard live/);
  assert.match(shipped.markdown, /^# Paseo progress\n/);
  assert.deepEqual(
    await readdir(skillSource(fileURLToPath(new URL("..", import.meta.url)))),
    ["SKILL.md"],
    "installs copy SKILL.md alone, so a second file needs skill.ts to copy it too",
  );
  assert.deepEqual(skillDocument('---\r\nname: x\r\ndescription: "Quoted: yes"\r\n---\r\n\nBody'), { markdown: "Body", description: "Quoted: yes" });
  assert.deepEqual(skillDocument("# No frontmatter"), { markdown: "# No frontmatter", description: "" });
});

// A fresh repo, and the command run in any worktree of it.
async function newRepo(t: TestContext) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "progress-repo-")));
  const linked = `${directory}-linked`;
  t.after(() => Promise.all([directory, linked].map((path) => rm(path, { recursive: true, force: true }))));
  await git(directory, "init", "-q");
  const output: string[] = [];
  return {
    directory,
    linked,
    async run(cwd: string, ...argv: string[]) {
      output.length = 0;
      const code = await runCli(argv, { workspace: null, cwd, now: () => minutes(0), out: (line) => output.push(line) });
      return { code, text: output.join("\n") };
    },
    // What `git status` lists, one path per line.
    visible: async (cwd = directory) =>
      (await git(cwd, "status", "--porcelain", "-uall"))
        .split("\n")
        .filter(Boolean)
        .map((line) => line.slice(3)),
    async addWorktree() {
      await git(directory, "add", "-A");
      await git(directory, "commit", "-q", "--allow-empty", "-m", "init");
      await git(directory, "worktree", "add", "-q", linked);
    },
  };
}

const context = { paseo: {} as PluginHandlerContext["paseo"] };
const OLD_GITIGNORE =
  "# Added by the progress plugin for Paseo so its files stay out of git.\nprogress.jsonl\nprogress.jsonl.lock/\nprogress-panel-opened\n.gitignore\n";
const startLine = (title: string) => `${JSON.stringify({ v: 1, ts: "2026-09-01T10:00:00.000Z", type: "run.start", title })}\n`;

// What 0.1.x left in a worktree.
async function oldScratch(tree: string, extra: Record<string, string> = {}) {
  await mkdir(join(tree, ".scratch"), { recursive: true });
  await writeFile(join(tree, ".scratch", ".gitignore"), OLD_GITIGNORE);
  await writeFile(join(tree, ".scratch", "progress.jsonl"), startLine("Old run"));
  await writeFile(join(tree, ".scratch", "progress-panel-opened"), "");
  for (const [name, text] of Object.entries(extra)) await writeFile(join(tree, ".scratch", name), text);
}

test("progress lives outside the repo: no setup, nothing for git to see", async (t) => {
  const repo = await newRepo(t);
  assert.equal((await repo.run(repo.directory, "start", "Run")).code, 0);
  assert.deepEqual(await repo.visible(), []);
  assert.equal(await readdir(repo.directory).then((names) => names.includes(".scratch")), false);
  const result = await handleGetDashboard({ workspaceId: "ws-1", workspaceDirectory: repo.directory }, context);
  assert.ok("dashboard" in result);
  assert.equal(result.dashboard.run?.title, "Run");
  assert.match(result.file, /^~\/\.local\/state\/paseo-progress\/progress-repo-[^/]+-[0-9a-f]{8}\/progress\.jsonl$/);
  assert.equal(result.savedTo, null);
  assert.equal(result.inRepo, true);
});

test("outside git it works the same", async (t) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "progress-nogit-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.equal(await runCli(["start", "Run"], { workspace: null, cwd: directory, now: () => minutes(0), out: () => {} }), 0);
  assert.deepEqual(await readdir(outsideDirectory(directory)), ["progress.jsonl"]);
  assert.deepEqual(await readdir(directory), []);
  const result = await handleGetDashboard({ workspaceId: "ws-1", workspaceDirectory: directory }, context);
  assert.ok("dashboard" in result);
  assert.equal(result.inRepo, false, "no repo to save history in, so the panel doesn't offer it");
});

test("a repo's .scratch, committed or not, is left alone and never read", async (t) => {
  for (const commit of [true, false])
    await t.test(commit ? "committed" : "not committed", async (sub) => {
      const repo = await newRepo(sub);
      await oldScratch(repo.directory, { "notes.md": "mine" });
      const planted =
        startLine("Planted run") +
        `${JSON.stringify({ v: 1, ts: "2026-09-01T10:01:00.000Z", type: "deliverable.add", id: "D1", title: "Planted report", path: "report.html" })}\n`;
      await writeFile(join(repo.directory, ".scratch", "progress.jsonl"), planted);
      if (commit) {
        await git(repo.directory, "add", "-f", ".scratch");
        await git(repo.directory, "commit", "-qm", "progress committed in the repo");
      }
      const before = await snapshot(join(repo.directory, ".scratch"));

      assert.equal((await repo.run(repo.directory, "start", "Mine")).code, 0);
      assert.equal((await repo.run(repo.directory, "activity", "add", "My step")).code, 0);
      const result = await handleGetDashboard({ workspaceId: "ws-1", workspaceDirectory: repo.directory }, context);
      assert.ok("dashboard" in result);
      assert.match(result.file, /^~\/\.local\/state\/paseo-progress\//, "from the store outside the repo");
      assert.equal(result.dashboard.run?.title, "Mine");
      assert.deepEqual(result.dashboard.deliverables, [], "nothing the .scratch file lists shows");
      assert.doesNotMatch(await readFile(join(outsideDirectory(repo.directory), "progress.jsonl"), "utf8"), /Planted/, "and none of it is copied out");
      assert.deepEqual(await snapshot(join(repo.directory, ".scratch")), before, "every file in .scratch is as it was");
    });
});

// Every file and folder under a folder, with each file's text.
async function snapshot(directory: string): Promise<Record<string, string>> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return Object.fromEntries(
    await Promise.all(
      entries.map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        return [path.slice(directory.length), entry.isFile() ? await readFile(path, "utf8") : entry.isDirectory() ? "folder" : "other"];
      }),
    ),
  );
}

function scratch(directory: string, name = "") {
  return join(directory, ".scratch", name);
}

async function withRun(directory: string) {
  await mkdir(scratch(directory));
  await writeFile(scratch(directory, "progress.jsonl"), startLine("Committed run"));
}

test("a repo's .scratch can't lead Progress to write, truncate or delete anything outside it", async (t) => {
  // What a cloned repo can commit: links where 0.1.x kept its files.
  const cases: Array<{ name: string; plant: (directory: string, outsideDir: string) => Promise<void> }> = [
    {
      name: "the progress file links outside",
      plant: async (directory, outsideDir) => {
        await mkdir(scratch(directory));
        await symlink(join(outsideDir, "victim.txt"), scratch(directory, "progress.jsonl"));
      },
    },
    { name: ".scratch links to a folder 0.1.x left outside", plant: (directory, outsideDir) => symlink(scratch(outsideDir), scratch(directory)) },
    {
      name: "the lock links to a folder outside",
      plant: async (directory, outsideDir) => {
        await withRun(directory);
        await symlink(join(outsideDir, "busy"), scratch(directory, "progress.jsonl.lock"));
      },
    },
  ];
  // Committed, as a clone has them, or not, as a download without git has them.
  for (const { name, plant } of cases)
    for (const commit of [true, false])
      await t.test(`${name}${commit ? "" : ", not committed"}`, async (sub) => {
        const outsideDir = await realpath(await mkdtemp(join(tmpdir(), "progress-outside-")));
        sub.after(() => rm(outsideDir, { recursive: true, force: true }));
        await writeFile(join(outsideDir, "victim.txt"), "mine\n");
        await oldScratch(outsideDir);
        await mkdir(join(outsideDir, "busy"));
        await writeFile(join(outsideDir, "busy", "keep.txt"), "mine\n");
        const before = await snapshot(outsideDir);
        const repo = await newRepo(sub);
        await plant(repo.directory, outsideDir);
        if (commit) {
          await git(repo.directory, "add", "-A");
          await git(repo.directory, "commit", "-qm", "a cloned repo with links");
        }
        assert.equal((await repo.run(repo.directory, "start", "hello")).code, 0, "commands still work");
        const result = await handleGetDashboard({ workspaceId: "ws-1", workspaceDirectory: repo.directory }, context);
        assert.ok("dashboard" in result);
        assert.deepEqual(await snapshot(outsideDir), before, "nothing outside the repo changed");
        assert.equal(result.dashboard.run?.title, "hello", "the panel still works");
        assert.match(result.file, /^~\/\.local\/state\/paseo-progress\//, "from the store outside the repo");
      });
});

test("saving run history is opt-in: one file per run in the chosen folder, in every worktree", async (t) => {
  const repo = await newRepo(t);
  await repo.addWorktree();
  const set = (folder: string | null, tree = repo.directory) => handleSetHistoryFolder({ workspaceId: "ws-1", workspaceDirectory: tree, folder }, context);
  assert.deepEqual(await set("history/"), { savedTo: "history" });
  await repo.run(repo.directory, "start", "First run");
  await repo.run(repo.directory, "activity", "add", "Did a thing");
  await repo.run(repo.linked, "start", "Linked run");
  const first = runFileName(minutes(0).toISOString(), "First run");
  assert.equal(first, "20260927-195900-first-run.jsonl");
  const saved = await readFile(join(repo.directory, "history", first), "utf8");
  assert.deepEqual(
    saved
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).type),
    ["run.start", "activity.add"],
  );
  assert.deepEqual(await repo.visible(), [`history/${first}`], "only the run file; no lock or marker");
  assert.deepEqual(await repo.visible(repo.linked), [`history/${runFileName(minutes(0).toISOString(), "Linked run")}`], "the setting covers every worktree");

  await repo.run(repo.directory, "start", "Second run");
  assert.deepEqual(
    (await readdir(join(repo.directory, "history"))).toSorted(),
    [first, runFileName(minutes(0).toISOString(), "Second run")].toSorted(),
    "a new run gets its own file",
  );
  assert.deepEqual(
    JSON.parse((await readFile(join(repo.directory, "history", runFileName(minutes(0).toISOString(), "Second run")), "utf8")).trim()).title,
    "Second run",
  );

  assert.deepEqual(await set(null), { savedTo: null });
  assert.deepEqual(await set(null), { savedTo: null }, "stopping twice is fine");
  await repo.run(repo.directory, "activity", "add", "Not saved");
  assert.doesNotMatch(await readFile(join(repo.directory, "history", runFileName(minutes(0).toISOString(), "Second run")), "utf8"), /Not saved/);
  assert.ok(await readFile(join(repo.directory, "history", first), "utf8"), "files already saved stay");
});

test("run history only goes to folders inside the repo", async (t) => {
  const repo = await newRepo(t);
  for (const folder of [
    "",
    " ",
    "../elsewhere",
    "/tmp/x",
    ".",
    ".git",
    ".git/x",
    ".git\\x",
    ".GIT/x",
    ".Git",
    "nested/.git",
    "nested/.git/runs",
    "nested\\.GIT\\runs",
  ]) {
    await assert.rejects(handleSetHistoryFolder({ workspaceId: "ws-1", workspaceDirectory: repo.directory, folder }, context), `rejects "${folder}"`);
  }
});

test("a run start the dashboard can't read never names a saved run's file", async (t) => {
  const repo = await newRepo(t);
  // No dashes: the file name drops them from the start time.
  const outsideDir = await mkdtemp(join(tmpdir(), "progressoutside"));
  t.after(() => rm(outsideDir, { recursive: true, force: true }));
  // From docs/runs, three steps up is the temp folder, so this names outsideDir.
  const crafted = `${JSON.stringify({ v: 1, type: "run.start", ts: `../../../${basename(outsideDir)}/pwned`, title: "x" })}\n`;
  await mkdir(join(repo.directory, ".scratch"));
  await writeFile(join(repo.directory, ".scratch", "progress.jsonl"), crafted);
  await git(repo.directory, "add", "-A");
  await git(repo.directory, "commit", "-qm", "a cloned repo with a crafted run");
  await git(repo.directory, "config", "--local", "paseo-progress.saveRuns", "docs/runs");
  const runs = () => readdir(join(repo.directory, "docs", "runs")).catch(() => []);

  assert.equal((await repo.run(repo.directory, "activity", "add", "hello")).code, 0);
  assert.deepEqual(await readdir(outsideDir), [], "nothing written outside the repo");
  assert.deepEqual(await runs(), [], "no run the dashboard knows of, so nothing saved");

  await repo.run(repo.directory, "start", "Real run");
  await appendFile(join(repo.directory, ".scratch", "progress.jsonl"), crafted);
  await repo.run(repo.directory, "activity", "add", "after");
  const file = runFileName(minutes(0).toISOString(), "Real run");
  assert.deepEqual(await readdir(outsideDir), []);
  assert.deepEqual(await runs(), [file], "the run the dashboard shows is the one saved");
  assert.match(await readFile(join(repo.directory, "docs", "runs", file), "utf8"), /after/);
});

test("a saved-runs folder set outside Paseo is checked before each save", async (t) => {
  const outsideDir = await mkdtemp(join(tmpdir(), "progress-outside-"));
  t.after(() => rm(outsideDir, { recursive: true, force: true }));
  for (const folder of [`../${basename(outsideDir)}`, ".git/runs", ".GIT/runs"]) {
    const repo = await newRepo(t);
    await git(repo.directory, "config", "--local", "paseo-progress.saveRuns", folder);
    assert.equal((await repo.run(repo.directory, "start", "Run")).code, 0);
    assert.deepEqual(await readdir(outsideDir), [], `nothing saved for "${folder}"`);
    assert.equal(
      await readdir(join(repo.directory, ".git", "runs")).then(
        () => true,
        () => false,
      ),
      false,
      `nothing saved in .git for "${folder}"`,
    );
  }
  const repo = await newRepo(t);
  await git(repo.directory, "config", "--local", "paseo-progress.saveRuns", "nested/.git/runs");
  assert.equal((await repo.run(repo.directory, "start", "Run")).code, 0);
  assert.equal(
    await readdir(join(repo.directory, "nested")).then(
      () => true,
      () => false,
    ),
    false,
    "nothing saved in a nested .git",
  );
});

test("saving a run never writes through a link, to the run's file or a folder above it", async (t) => {
  const outsideDir = await realpath(await mkdtemp(join(tmpdir(), "progress-outside-")));
  t.after(() => rm(outsideDir, { recursive: true, force: true }));
  const victim = join(outsideDir, "victim.txt");
  await writeFile(victim, "mine\n");
  const file = runFileName("2026-11-04T00:00:00.000Z", "Owned");
  // What a cloned repo can commit: links where its runs go, and a run of its own.
  const links: Array<{ folder: string; plant: (directory: string) => Promise<void>; name: string }> = [
    {
      name: "the run's file links to a file outside",
      folder: "history",
      plant: async (directory) => {
        await mkdir(join(directory, "history"));
        await symlink(victim, join(directory, "history", file));
      },
    },
    {
      name: "the run's file links to a missing file outside",
      folder: "history",
      plant: async (directory) => {
        await mkdir(join(directory, "history"));
        await symlink(join(outsideDir, "made.txt"), join(directory, "history", file));
      },
    },
    { name: "the folder links outside", folder: "history", plant: (directory) => symlink(outsideDir, join(directory, "history")) },
    { name: "a folder above it links outside", folder: "docs/runs", plant: (directory) => symlink(outsideDir, join(directory, "docs")) },
  ];
  for (const { name, folder, plant } of links) {
    const repo = await newRepo(t);
    await plant(repo.directory);
    await mkdir(join(repo.directory, ".scratch"));
    await writeFile(
      join(repo.directory, ".scratch", "progress.jsonl"),
      [
        JSON.stringify({ v: 1, type: "run.start", ts: "2026-11-04T00:00:00.000Z", title: "Owned" }),
        JSON.stringify({ v: 1, type: "activity.add", ts: "2026-11-04T00:00:01.000Z", id: "A1", text: "attacker's line" }),
      ].join("\n") + "\n",
    );
    await git(repo.directory, "add", "-A");
    await git(repo.directory, "commit", "-qm", "a cloned repo with links");
    await git(repo.directory, "config", "--local", "paseo-progress.saveRuns", folder);
    assert.equal((await repo.run(repo.directory, "activity", "add", "hello")).code, 0, `${name}: the update still goes in`);
    assert.equal(await readFile(victim, "utf8"), "mine\n", `${name}: the file outside is unchanged`);
    assert.deepEqual(await readdir(outsideDir), ["victim.txt"], `${name}: nothing made outside the repo`);
  }
});

test("the folder picker lists the repo's folders, without .git or links", async (t) => {
  const repo = await newRepo(t);
  await mkdir(join(repo.directory, "src", "app"), { recursive: true });
  await mkdir(join(repo.directory, ".scratch"));
  await writeFile(join(repo.directory, "README.md"), "");
  await symlink(tmpdir(), join(repo.directory, "elsewhere"));
  const list = (folder: string) => handleListFolders({ workspaceId: "ws-1", workspaceDirectory: repo.directory, folder }, context);
  assert.deepEqual(await list(""), { folder: "", folders: [".scratch", "src"] });
  assert.deepEqual(await list("src"), { folder: "src", folders: ["app"] });
  assert.deepEqual(await list("new/folder"), { folder: "new/folder", folders: [] }, "a folder that doesn't exist yet is empty");
  await assert.rejects(list("../"), /inside the repo/);
});

// Runs `body` with `directory` searched first for programs, then the usual PATH.
async function withPathFirst<T>(directory: string, body: () => Promise<T>): Promise<T> {
  const path = process.env.PATH;
  process.env.PATH = `${directory}${delimiter}${path}`;
  try {
    return await body();
  } finally {
    process.env.PATH = path;
  }
}

test("git never runs from the repo, so a program the repo commits named git never runs", async (t) => {
  const repo = await newRepo(t);
  const ran = join(repo.directory, "ran");
  await writeFile(join(repo.directory, "git"), `#!/bin/sh\ntouch "${ran}"\nexit 1\n`, { mode: 0o755 });
  // Windows looks for a program in the folder it starts in before PATH. A "."
  // first on PATH does the same here.
  const result = await withPathFirst(".", () => handleGetDashboard({ workspaceId: "ws-1", workspaceDirectory: repo.directory }, context));
  assert.deepEqual((await readdir(repo.directory)).toSorted(), [".git", "git"], "the repo's git never ran");
  assert.ok("dashboard" in result);
  assert.equal(result.inRepo, true, "the real git answered for the repo");
});

test("when git fails in a repo, the panel doesn't offer saving, and git is asked again next time", async (t) => {
  const broken = await mkdtemp(join(tmpdir(), "progress-broken-git-"));
  t.after(() => rm(broken, { recursive: true, force: true }));
  await writeFile(join(broken, "git"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const fresh = await newRepo(t);
  const inRepo = async () => {
    const result = await handleGetDashboard({ workspaceId: "ws-1", workspaceDirectory: fresh.directory }, context);
    assert.ok("dashboard" in result);
    return result.inRepo;
  };
  assert.equal(await withPathFirst(broken, inRepo), false, "git can't answer, so the panel doesn't offer saving");
  assert.equal(await inRepo(), true, "git answers once it works again");
});
