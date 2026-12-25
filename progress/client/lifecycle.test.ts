import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));

// The harness runs plugin code in its own realm; compare plain copies.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const fetchNothing = async () => ({ configured: false });

test("registers the Progress panel and a Command Center item that opens it as a tab", async () => {
  const h = clientHarness(directory);
  const stop = h.load("index.client.tsx").default(h.client);
  assert.deepEqual(plain(h.panels.map(({ id, title, locations }) => ({ id, title, locations }))), [
    { id: "progress", title: "Progress", locations: ["explorer"] },
  ]);
  const [item] = h.commandItems;
  assert.equal(item.title, "Open Progress");
  item.onSelect({ openPanel: (id: string, options?: object) => h.client.openPanel(id, { workspaceId: "w", ...options }) });
  assert.deepEqual(plain(h.openedPanels), [{ id: "progress", workspaceId: "w", location: "explorer" }], "Command Center opens the panel in Explorer");
  assert.deepEqual(
    plain(h.settingsScreens.map(({ id, title }) => ({ id, title }))),
    [{ id: "settings", title: "Settings" }],
    "the plugin has a Settings page in Paseo's Settings",
  );
  assert.equal(h.screens.length, 0, "an HTML deliverable opens in Paseo's own preview, not a screen of Progress's");
  assert.deepEqual(
    plain(h.filePanels.map(({ id, files }) => ({ id, files }))),
    [{ id: "pdf", files: { extensions: ["pdf"] } }],
    "Progress shows PDFs opened in a tab",
  );
  assert.equal(h.requests.length, 0, "nothing is read until a panel is shown");
  stop();
  assert.ok(
    h.panels.every((panel) => panel.removed) &&
      h.commandItems.every((entry) => entry.removed) &&
      h.settingsScreens.every((entry) => entry.removed) &&
      h.filePanels.every((entry) => entry.removed),
  );
});

test("on Android, PDFs opened in a tab keep Paseo's own panel", () => {
  const h = clientHarness(directory, { "react-native": { Platform: { OS: "android" } } });
  h.load("index.client.tsx").default(h.client)();
  assert.equal(h.filePanels.length, 0);
});

test("on a phone, Progress opens in Explorer", () => {
  const h = clientHarness(directory, { "react-native": { Platform: { OS: "ios" } } });
  const stop = h.load("index.client.tsx").default(h.client);
  assert.deepEqual(JSON.parse(JSON.stringify(h.panels.map(({ id, locations }) => ({ id, locations })))), [{ id: "progress", locations: ["explorer"] }]);
  h.commandItems[0].onSelect({ openPanel: (id: string, options?: object) => h.client.openPanel(id, { workspaceId: "w", ...options }) });
  assert.deepEqual(JSON.parse(JSON.stringify(h.openedPanels)), [{ id: "progress", workspaceId: "w", location: "explorer" }]);
  stop();
});

test("the panel polls only once the workspace directory is known and shares one query per workspace", async () => {
  const { QueryClient, QueryObserver } = await import("@tanstack/react-query");
  const h = clientHarness(directory);
  const { dashboardQueryOptions, POLL_MS } = h.load("client/dashboard-query.ts");
  let calls = 0;
  const fetchDashboard = async (input: { workspaceDirectory: string }) => {
    calls++;
    return { configured: false, dashboard: { run: null, tickets: [], stuck: [], workspaceDirectory: input.workspaceDirectory } };
  };
  assert.equal(dashboardQueryOptions(fetchDashboard, "host", "w", null).enabled, false);
  const options = dashboardQueryOptions(fetchDashboard, "host", "w", "/w");
  assert.equal(options.enabled, true);
  assert.equal(options.refetchInterval, POLL_MS);
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = new QueryObserver(cache, options);
  const second = new QueryObserver(cache, options);
  const stops = [first.subscribe(() => {}), second.subscribe(() => {})];
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1);
  assert.equal((first.getCurrentResult().data as any)?.dashboard.workspaceDirectory, "/w");
  for (const stop of stops) stop();
  cache.clear();
});

test("a ticket only overdue on a host before 1.24.0 isn't stuck", async () => {
  const { dashboardQueryOptions } = clientHarness(directory).load("client/dashboard-query.ts");
  const stuck = [{ kind: "overdue" }, { kind: "blocked" }];
  const { dashboard } = await dashboardQueryOptions(async () => ({ dashboard: { stuck } }), "host", "w", "/w").queryFn();
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard.stuck)), [{ kind: "blocked" }]);
});

test("a panel out of sight stops reading the dashboard", () => {
  const { dashboardQueryOptions } = clientHarness(directory).load("client/dashboard-query.ts");
  assert.equal(dashboardQueryOptions(fetchNothing, "host", "w", "/w", undefined, false).enabled, false);
  assert.equal(dashboardQueryOptions(fetchNothing, "host", "w", "/w", undefined, true).enabled, true);
});

test("pills read nothing while the app is in the background and check every worktree on return", async () => {
  const page = { visibilityState: "visible", listeners: new Set<() => void>() };
  const document = {
    get visibilityState() {
      return page.visibilityState;
    },
    addEventListener: (_type: string, listener: () => void) => page.listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => page.listeners.delete(listener),
  };
  const setPage = (state: string) => {
    page.visibilityState = state;
    for (const listener of page.listeners) listener();
  };
  const h = clientHarness(directory, {}, { document });
  const { contributePills, PILL_POLL_MS } = h.load("client/pills.tsx");
  h.responses["progress.attention"] = openRun();
  const stop = contributePills(h.client);
  h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }, { agent: { id: "b", workspaceId: "v" } }]);
  h.workspaces.bootstrap([
    { id: "w", workspaceDirectory: "/w", projectRootPath: "/w" },
    { id: "v", workspaceDirectory: "/v", projectRootPath: "/v" },
  ]);
  await h.flush();
  const reads = () => h.requests.filter((request) => request.name === "progress.attention").length;
  setPage("hidden");
  const hiddenAt = reads();
  for (let poll = 0; poll < 3; poll++) {
    await h.tick(PILL_POLL_MS);
    await h.flush();
  }
  assert.equal(reads(), hiddenAt, "no reads while hidden");
  setPage("visible");
  await h.flush();
  assert.equal(reads() - hiddenAt, 2, "both worktrees are checked on return");
  stop();
  assert.equal(page.listeners.size, 0, "the visibility listener is removed");
});

test("an unchanged reply keeps the dashboard the panel already has", async () => {
  const h = clientHarness(directory);
  const { dashboardQueryOptions } = h.load("client/dashboard-query.ts");
  const held = { configured: true, dashboard: {}, version: "v1" };
  const sent: Array<{ since?: string }> = [];
  const fetchDashboard = async (input: { since?: string }) => {
    sent.push(input);
    return { unchanged: true, version: "v1" };
  };
  const options = dashboardQueryOptions(fetchDashboard, "host", "w", "/w", () => held);
  assert.equal(await options.queryFn(), held, "the same object, so nothing re-renders");
  assert.equal(sent[0].since, "v1");
});

test("tapping a question reference copies it in the reply format", () => {
  const h = clientHarness(directory, { "@getpaseo/plugin/client/ui": {} });
  const { replyPrefix, replyWithChoice } = h.load("client/questions.tsx");
  assert.equal(replyPrefix({ id: "Q7", title: "Row spacing" }), "Q7 (Row spacing): ");
  assert.equal(replyWithChoice({ id: "Q7", title: "Row spacing" }, "B"), "Q7 (Row spacing): B", "an option's Copy button adds its letter");
});

function attentionWith(questions: number, stuck: number, run: { open?: boolean } = {}) {
  return { configured: true, questions, stuck, run: run.open ? "ticketsLeft" : "closed" };
}

function report(questions: number, stuck: number, run: "closed" | "ticketsLeft" | "ticketsSettled") {
  return { configured: true, questions, stuck, run };
}

function openRun(questions = 0) {
  return attentionWith(questions, 0, { open: true });
}

test("one rule decides what the pill shows, its icon, and whether pressing it opens the popover", () => {
  const { pillFor, isIdle } = clientHarness(directory).load("client/pill-state.ts");
  const working = { panelShowing: false, running: true };
  const quiet = { panelShowing: false, running: false };
  const onScreen = { panelShowing: true, running: true };
  type Workspace = { panelShowing: boolean; running: boolean };
  const cases: Array<[string, unknown, Workspace, unknown]> = [
    ["no progress file", { ...report(2, 1, "ticketsLeft"), configured: false }, working, null],
    ["questions and stuck", report(2, 1, "ticketsLeft"), working, { mode: "attention", label: "2Q · 1 stuck", icon: "stuck" }],
    ["questions only keep the full word", report(12, 0, "ticketsLeft"), working, { mode: "attention", label: "12 questions", icon: "questions" }],
    ["stuck only", report(0, 2, "ticketsLeft"), working, { mode: "attention", label: "2 stuck", icon: "stuck" }],
    ["one question, even after the run closed", report(1, 0, "closed"), working, { mode: "attention", label: "1 question", icon: "questions" }],
    ["questions even while the panel is on screen", report(1, 0, "ticketsLeft"), onScreen, { mode: "attention", label: "1 question", icon: "questions" }],
    ["an open run, panel out of sight, agent working", report(0, 0, "ticketsLeft"), working, { mode: "open", label: "Progress", icon: "working" }],
    ["an open run, panel out of sight, agent stopped", report(0, 0, "ticketsLeft"), quiet, { mode: "open", label: "Progress", icon: "checklist" }],
    ["every ticket settled, agent still running", report(0, 0, "ticketsSettled"), working, { mode: "open", label: "Progress", icon: "checklist" }],
    ["the panel is on screen", report(0, 0, "ticketsLeft"), onScreen, null],
    ["a finished run", report(0, 0, "closed"), working, null],
  ];
  for (const [name, input, workspace, expected] of cases) {
    assert.deepEqual(JSON.parse(JSON.stringify(pillFor(input, workspace))), expected, name);
  }
  assert.equal(pillFor(undefined, working), null, "not read yet");
  assert.equal(isIdle(report(0, 0, "closed")), true);
  assert.equal(isIdle(report(0, 0, "ticketsSettled")), false, "a settled run isn't finished yet");
  assert.equal(isIdle(report(1, 0, "closed")), false, "a question left on a closed run still counts");
});

test("the pill counts a running agent on a working ticket, even from another workspace", () => {
  const { runsElsewhere } = clientHarness(directory).load("client/pill-state.ts");
  const withAgents = { ...report(0, 0, "ticketsLeft"), agents: ["lead", "helper-1"] };
  assert.equal(runsElsewhere(withAgents, new Set(["helper-1", "someone-else"])), true, "a helper on a working ticket runs");
  assert.equal(runsElsewhere(withAgents, new Set(["someone-else"])), false, "agents on no working ticket don't count");
  assert.equal(runsElsewhere(report(0, 0, "ticketsLeft"), new Set(["helper-1"])), false, "a report from before agents were sent");
  assert.equal(runsElsewhere(undefined, new Set(["helper-1"])), false, "not read yet");
});

test("an agent's composer shows a pill while its workspace has questions waiting or something stuck", async () => {
  const h = clientHarness(directory);
  const { contributePills, PILL_POLL_MS } = h.load("client/pills.tsx");
  h.responses["progress.attention"] = attentionWith(2, 1);
  const stop = contributePills(h.client);
  h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }, { agent: { id: "idle", workspaceId: "other" } }]);
  h.workspaces.bootstrap([
    { id: "w", workspaceDirectory: "/w", projectRootPath: "/w" },
    { id: "other", workspaceDirectory: "/other", projectRootPath: "/other" },
    { id: "no-agents", workspaceDirectory: "/none", projectRootPath: "/none" },
  ]);
  await h.flush();
  const readDirectories = new Set(h.requests.map((request) => request.input.workspaceDirectory));
  assert.ok(!readDirectories.has("/none"), "workspaces without agents are not read");
  const active = () => h.registrations.filter((entry) => !entry.removed) as unknown as Array<{ agentId: string; placement: string; button: any }>;
  assert.equal(active().length, 2, "one pill per agent in a workspace that needs attention");
  const pill = active().find((entry) => entry.agentId === "a");
  assert.equal(pill?.placement, "composer");
  assert.equal(pill?.button.label, "2Q · 1 stuck");
  assert.equal(pill?.button.behavior.kind, "popover", "the pill opens a popover with the questions");
  // The popover's Open Progress button opens the panel in Explorer.
  pill?.button.behavior.Content({ workspaceId: "w", close() {} }).props.children.props.openPanel();
  assert.deepEqual(JSON.parse(JSON.stringify(h.openedPanels)), [{ id: "progress", workspaceId: "w", location: "explorer" }]);

  h.responses["progress.attention"] = attentionWith(1, 0);
  await h.tick(PILL_POLL_MS);
  await h.flush();
  assert.equal(active().find((entry) => entry.agentId === "a")?.button.label, "1 question");

  h.responses["progress.attention"] = attentionWith(0, 0);
  await h.tick(PILL_POLL_MS);
  await h.flush();
  assert.equal(active().length, 0, "the pill disappears when nothing needs the user");

  stop();
  assert.equal(h.agents.listenerCount, 0);
  assert.equal(h.workspaces.listenerCount, 0);
  assert.equal(h.timers.size, 0, "no polling after cleanup");
});

test("a workspace without a progress file never shows a pill", async () => {
  const h = clientHarness(directory);
  h.responses["progress.attention"] = { configured: false, questions: 0, stuck: 0, run: "closed" };
  const stop = h.load("client/pills.tsx").contributePills(h.client);
  h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }]);
  h.workspaces.bootstrap([{ id: "w", workspaceDirectory: "/w", projectRootPath: "/w" }]);
  await h.flush();
  assert.equal(h.registrations.length, 0);
  stop();
});

test("a worktree with nothing going on is checked every 30 seconds instead of every 5", async () => {
  const h = clientHarness(directory);
  const { contributePills, PILL_POLL_MS, IDLE_POLL_EVERY } = h.load("client/pills.tsx");
  h.responses["progress.attention"] = { configured: false, questions: 0, stuck: 0, run: "closed" };
  const stop = contributePills(h.client);
  h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }]);
  h.workspaces.bootstrap([{ id: "w", workspaceDirectory: "/w", projectRootPath: "/w" }]);
  await h.flush();
  const reads = () => h.requests.filter((request) => request.name === "progress.attention").length;
  const before = reads();
  for (let poll = 0; poll < IDLE_POLL_EVERY; poll++) {
    await h.tick(PILL_POLL_MS);
    await h.flush();
  }
  assert.equal(reads() - before, 1, "one check across six polls");
  stop();
});

test("an agent update checks a worktree whose last run is closed, so a new run's question shows soon", async () => {
  const h = clientHarness(directory);
  const { contributePills } = h.load("client/pills.tsx");
  h.responses["progress.attention"] = attentionWith(0, 0);
  const stop = contributePills(h.client);
  h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }]);
  h.workspaces.bootstrap([{ id: "w", workspaceDirectory: "/w", projectRootPath: "/w" }]);
  await h.flush();
  const reads = () => h.requests.filter((request) => request.name === "progress.attention").length;
  const before = reads();
  const realNow = Date.now;
  Date.now = () => realNow() + 60_000;
  try {
    h.responses["progress.attention"] = attentionWith(1, 0, { open: true });
    h.agents.update({ kind: "upsert", agent: { id: "a", workspaceId: "w" } });
    await h.flush();
  } finally {
    Date.now = realNow;
  }
  assert.equal(reads() - before, 1);
  assert.equal((h.registrations.find((entry) => !entry.removed) as any)?.button.label, "1 question");
  stop();
});

async function pillsFor(platform: "web" | "ios" | "android" = "web") {
  const h = clientHarness(directory, { "react-native": { Platform: { OS: platform } } });
  const { contributePills, PILL_POLL_MS } = h.load("client/pills.tsx");
  const { panelShown } = h.load("client/panel-visibility.ts");
  h.responses["progress.attention"] = openRun();
  const stop = contributePills(h.client);
  h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }]);
  h.workspaces.bootstrap([{ id: "w", workspaceDirectory: "/w", projectRootPath: "/w" }]);
  await h.flush();
  const label = () => (h.registrations.find((entry) => !entry.removed) as unknown as { button: any } | undefined)?.button.label ?? null;
  const poll = async () => {
    await h.tick(PILL_POLL_MS);
    await h.flush();
  };
  return { h, stop, panelShown: panelShown as (workspaceId: string) => () => void, label, poll };
}

test("an open run shows a Progress pill whenever its panel is out of sight", async () => {
  const { h, stop, panelShown, label, poll } = await pillsFor();
  assert.equal(label(), "Progress");
  (h.registrations.find((entry) => !entry.removed) as unknown as { button: any }).button.behavior.onPress();
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.openedPanels)),
    [{ id: "progress", workspaceId: "w", location: "explorer" }],
    "pressing it opens the panel in Explorer",
  );

  const hide = panelShown("w");
  assert.equal(label(), null, "gone as soon as the panel is on screen");
  await poll();
  assert.equal(label(), null, "and stays gone while it is");
  hide();
  assert.equal(label(), "Progress", "back as soon as the panel is out of sight");
  hide();
  assert.equal(label(), "Progress", "hiding the same panel twice counts once");

  const other = panelShown("elsewhere");
  assert.equal(label(), "Progress", "a panel for another workspace doesn't count");
  other();
  stop();
});

test("the pill stays away while any of the workspace's panels is on screen", async () => {
  const { stop, panelShown, label } = await pillsFor();
  const explorer = panelShown("w");
  const tab = panelShown("w");
  explorer();
  assert.equal(label(), null, "the tab is still showing");
  tab();
  assert.equal(label(), "Progress");
  stop();
});

test("questions take the pill over while the panel is on screen, and a finished run shows nothing", async () => {
  const { h, stop, panelShown, label, poll } = await pillsFor();
  const hide = panelShown("w");
  h.responses["progress.attention"] = openRun(2);
  await poll();
  assert.equal(label(), "2 questions");
  h.responses["progress.attention"] = openRun();
  await poll();
  assert.equal(label(), null, "and hand it back to nothing while the panel is on screen");
  hide();
  h.responses["progress.attention"] = attentionWith(0, 0);
  await poll();
  assert.equal(label(), null, "a finished run with nothing waiting");
  stop();
});

for (const platform of ["ios", "android"] as const) {
  test(`on ${platform}, an open run keeps a Progress pill even while the panel is on screen`, async () => {
    const { h, stop, panelShown, label } = await pillsFor(platform);
    panelShown("w");
    assert.equal(label(), "Progress", "native can't tell when the panel is out of sight");
    (h.registrations.find((entry) => !entry.removed) as unknown as { button: any }).button.behavior.onPress();
    assert.deepEqual(JSON.parse(JSON.stringify(h.openedPanels)), [{ id: "progress", workspaceId: "w", location: "explorer" }]);
    stop();
  });
}

test("local deliverable paths resolve against the workspace directory", () => {
  const h = clientHarness(directory, { "@getpaseo/plugin/client/ui": {} });
  const { absolutePath } = h.load("client/deliverables.tsx");
  assert.equal(absolutePath(".scratch/shots", "/repo/"), "/repo/.scratch/shots");
  assert.equal(absolutePath("/tmp/x.png", "/repo"), "/tmp/x.png");
  assert.equal(absolutePath("./", "/repo"), "/repo/");
});

test("a failed request shows the handler's own words, without Paseo's log wrapper", () => {
  const { errorText } = clientHarness(directory).load("client/errors.ts");
  assert.equal(
    errorText(new Error("Request failed: Can't open files on steve-dev requestType=plugin.rpc.invoke.request code=handler_error"), "Could not open it"),
    "Can't open files on steve-dev",
  );
  assert.equal(errorText(new Error("shots/a.png no longer exists."), "Could not open it"), "shots/a.png no longer exists.");
  assert.equal(errorText("not an error", "Could not open it"), "Could not open it");
});

test("the install banner shows until the command is installed and reachable", () => {
  const h = clientHarness(directory, { "@getpaseo/plugin/client/ui": {} });
  const { launcherNotice } = h.load("client/launcher.tsx");
  const path = "/Users/s/.local/bin/paseo-progress";
  assert.equal(launcherNotice({ path, state: "missing", onPath: true }).action, "Install command");
  assert.match(
    launcherNotice({ path, state: "missing", onPath: true }).text,
    /isn't installed yet\. Installing adds it at \/Users\/s\/\.local\/bin\/paseo-progress/,
  );
  assert.equal(launcherNotice({ path, state: "outdated", onPath: true }).action, "Update command");
  assert.equal(launcherNotice({ path, state: "foreign", onPath: true }).action, undefined, "never offers to replace another file");
  assert.equal(launcherNotice({ path, state: "current", onPath: true }), null);
  assert.match(launcherNotice({ path, state: "current", onPath: false }).text, /need the full path/);
});

test("with Paseo tools on, the command banner only offers an optional install; with tools off it reads as before", () => {
  const h = clientHarness(directory, { "@getpaseo/plugin/client/ui": {} });
  const { launcherNotice, setupNotice } = h.load("client/launcher.tsx");
  const path = "/Users/s/.local/bin/paseo-progress";
  const states = ["missing", "outdated", "foreign", "current"].flatMap((state) => [true, false].map((onPath) => ({ path, state, onPath })));
  for (const status of states) {
    assert.deepEqual(setupNotice(status, "off"), launcherNotice(status), `tools off, ${status.state}`);
  }
  const toolsOn = "Agents record progress with Paseo tools. The paseo-progress command is a fallback for agents without them.";
  assert.deepEqual(plain(setupNotice({ path, state: "missing", onPath: true }, "on")), { text: toolsOn, action: "Install command" });
  assert.deepEqual(plain(setupNotice({ path, state: "outdated", onPath: true }, "on")), { text: toolsOn, action: "Update command" });
  assert.equal(setupNotice({ path, state: "current", onPath: false }, "on"), null, "the command's PATH matters less once agents have tools");
  assert.equal(setupNotice({ path, state: "foreign", onPath: true }, "on"), null);
});

test("app-side code imports no Node modules, which Paseo refuses to bundle into the app", () => {
  const files = ["client", "shared"].flatMap((folder) =>
    readdirSync(join(directory, folder))
      .filter((name) => /\.tsx?$/.test(name) && !name.endsWith(".test.ts"))
      .map((name) => join(folder, name)),
  );
  const offenders = files.filter((file) => /from\s+["']node:|require\(["']node:/.test(readFileSync(join(directory, file), "utf8")));
  assert.deepEqual(offenders, []);
});
