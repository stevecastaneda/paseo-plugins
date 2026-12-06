import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));

// The harness runs plugin code in its own realm; compare plain copies.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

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
    return { configured: false, dashboard: { run: null, tickets: [], workspaceDirectory: input.workspaceDirectory } };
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

test("an unchanged reply keeps the dashboard the panel already has", async () => {
  const h = clientHarness(directory);
  const { dashboardQueryOptions } = h.load("client/dashboard-query.ts");
  const held = { configured: true, dashboard: {}, panelOpened: true, version: "v1" };
  const sent: Array<{ since?: string }> = [];
  const fetchDashboard = async (input: { since?: string }) => {
    sent.push(input);
    return { unchanged: true, version: "v1" };
  };
  const options = dashboardQueryOptions(fetchDashboard, "host", "w", "/w", () => held);
  assert.equal(await options.queryFn(), held, "the same object, so nothing re-renders");
  assert.equal(sent[0].since, "v1");
});

test("the clipboard and its confirmation use the same displayed reference and user choice or words", async () => {
  const writes: string[] = [], notices: string[] = [];
  let result = "ready";
  const React = await import("react");
  let messages: unknown;
  const h = clientHarness(directory, {
    react: { ...React, useContext: () => ({ locale: "en", messages }) },
    "@getpaseo/plugin/client": { useRpc: () => async () => ({ result }) },
    "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries() {} }) },
    "@getpaseo/plugin/client/ui": { copyText: async (s: string) => writes.push(s), useToast: () => ({ show: (s: string) => notices.push(s), error() {} }) },
  });
  messages = h.load("client/i18n.ts").messagesFor("en");
  const copy = h.load("client/questions.tsx").useCopy({ workspaceId: "w", workspaceDirectory: "/repo" });
  const q = { id: "Q7", title: "Row spacing", question: "Which gap?", options: [{ letter: "B" }], binding: "seen" };
  for (const answer of [undefined, { choice: "B" }, { words: "B" }, { words: "- wide\n- even" }]) assert.equal(await copy(q, answer), true);
  assert.deepEqual(writes, ["Q7", "Q7 B", "Q7: B", "Q7:\n- wide\n- even"]);
  assert.deepEqual(notices, writes.map(s => `Copied "${s}". Paste it to your agent.`));
  assert.equal(await copy({ ...q, id: "Spacing" }), false);
  result = "stale";
  assert.equal(await copy(q, { choice: "B" }), false);
  assert.equal(writes.length, 4);
});

function attentionWith(questions: number, stuck: number, run: { open?: boolean; panelOpened?: boolean } = {}) {
  return { configured: true, questions, stuck, run: run.open ? "ticketsLeft" : "closed", panelOpened: run.panelOpened ?? false };
}

function report(questions: number, stuck: number, run: "closed" | "ticketsLeft" | "ticketsSettled", panelOpened: boolean) {
  return { configured: true, questions, stuck, run, panelOpened };
}

function openRun(panelOpened: boolean, questions = 0) {
  return attentionWith(questions, 0, { open: true, panelOpened });
}

test("one rule decides what the pill shows, its icon, and whether pressing it opens the popover", () => {
  const { pillFor, isIdle } = clientHarness(directory).load("client/pill-state.ts");
  const desktop = { phone: false, running: true, panelVisible: false };
  const desktopQuiet = { ...desktop, running: false };
  const visible = { ...desktop, panelVisible: true };
  const phone = { phone: true, running: true, panelVisible: true };
  const phoneQuiet = { ...phone, running: false };
  const cases: Array<[string, unknown, typeof desktop, unknown]> = [
    ["no progress file", { ...report(2, 1, "ticketsLeft", false), configured: false }, desktop, null],
    ["questions and stuck", report(2, 1, "ticketsLeft", true), desktop, { mode: "attention", label: "2Q · 1 stuck", icon: "stuck" }],
    ["questions only keep the full word", report(12, 0, "ticketsLeft", true), desktop, { mode: "attention", label: "12 questions", icon: "questions" }],
    ["stuck only", report(0, 2, "ticketsLeft", true), desktop, { mode: "attention", label: "2 stuck", icon: "stuck" }],
    ["one question, even after the run closed", report(1, 0, "closed", true), desktop, { mode: "attention", label: "1 question", icon: "questions" }],
    ["a new run's panel never opened, agent working", report(0, 0, "ticketsLeft", false), desktop, { mode: "started", label: "Progress", icon: "working" }],
    [
      "a new run's panel never opened, agent stopped",
      report(0, 0, "ticketsLeft", false),
      desktopQuiet,
      { mode: "started", label: "Progress", icon: "checklist" },
    ],
    ["every ticket settled, agent still running", report(0, 0, "ticketsSettled", false), desktop, { mode: "started", label: "Progress", icon: "checklist" }],
    ["a finished run never nudges", report(0, 0, "closed", false), desktop, null],
    ["panel opened before, but now hidden", report(0, 0, "ticketsLeft", true), desktop, { mode: "open", label: "Progress", icon: "working" }],
    ["settled but unfinished run can still be opened", report(0, 0, "ticketsSettled", true), desktop, { mode: "open", label: "Progress", icon: "checklist" }],
    ["panel currently visible", report(0, 0, "ticketsLeft", true), visible, null],
    ["visibility wins before the opened marker is saved", report(0, 0, "ticketsLeft", false), visible, null],
    ["visible panel does not hide attention", report(2, 1, "closed", true), visible, { mode: "attention", label: "2Q · 1 stuck", icon: "stuck" }],
    ["panel opened, a phone needs the way in", report(0, 0, "ticketsLeft", true), phone, { mode: "open", label: "Progress", icon: "working" }],
    ["a phone while the agent is stopped", report(0, 0, "ticketsLeft", true), phoneQuiet, { mode: "open", label: "Progress", icon: "checklist" }],
    ["a phone once every ticket is settled", report(0, 0, "ticketsSettled", true), phone, { mode: "open", label: "Progress", icon: "checklist" }],
    ["a phone after the run finished", report(0, 0, "closed", true), phone, null],
  ];
  for (const [name, input, workspace, expected] of cases) {
    assert.deepEqual(JSON.parse(JSON.stringify(pillFor(input, workspace))), expected, name);
  }
  assert.equal(pillFor(undefined, desktop), null, "not read yet");
  assert.equal(isIdle(report(0, 0, "closed", true)), true);
  assert.equal(isIdle(report(0, 0, "ticketsSettled", true)), false, "a settled run isn't finished yet");
  assert.equal(isIdle(report(1, 0, "closed", true)), false, "a question left on a closed run still counts");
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
  h.responses["progress.attention"] = { configured: false, questions: 0, stuck: 0, run: "closed", panelOpened: false };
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
  h.responses["progress.attention"] = { configured: false, questions: 0, stuck: 0, run: "closed", panelOpened: false };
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
    h.responses["progress.attention"] = attentionWith(1, 0, { open: true, panelOpened: true });
    h.agents.update({ kind: "upsert", agent: { id: "a", workspaceId: "w" } });
    await h.flush();
  } finally {
    Date.now = realNow;
  }
  assert.equal(reads() - before, 1);
  assert.equal((h.registrations.find((entry) => !entry.removed) as any)?.button.label, "1 question");
  stop();
});

test("a run restores its Progress pill when the panel is no longer visible", async () => {
  const h = clientHarness(directory);
  const { contributePills, PILL_POLL_MS } = h.load("client/pills.tsx");
  const layout = h.client.workspaceLayout("w");
  const hidden = layout.get();
  const shown = {
    ...hidden,
    explorer: { visible: true },
    panes: [{ id: "explorer", kind: "explorer", tabIds: ["progress-tab"], activeTabId: "progress-tab" }],
    tabs: [{ id: "progress-tab", paneId: "explorer", panelId: "progress/progress" }],
  };
  h.responses["progress.attention"] = openRun(false);
  const stop = contributePills(h.client);
  h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }]);
  h.workspaces.bootstrap([{ id: "w", workspaceDirectory: "/w", projectRootPath: "/w" }]);
  await h.flush();
  const active = () => h.registrations.filter((entry) => !entry.removed) as unknown as Array<{ button: any }>;
  assert.equal(active()[0]?.button.label, "Progress");
  active()[0].button.behavior.onPress();
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.openedPanels)),
    [{ id: "progress", workspaceId: "w", location: "explorer" }],
    "pressing it opens the panel in Explorer",
  );

  h.responses["progress.attention"] = openRun(false, 2);
  await h.tick(PILL_POLL_MS);
  await h.flush();
  assert.equal(active()[0]?.button.label, "2 questions", "questions take the pill over");
  h.responses["progress.attention"] = openRun(false);
  await h.tick(PILL_POLL_MS);
  await h.flush();
  assert.equal(active()[0]?.button.label, "Progress", "and hand it back while the panel hasn't been opened");

  layout.set(shown);
  assert.equal(active().length, 0, "opening the panel removes it at once");
  h.responses["progress.attention"] = openRun(true);
  await h.tick(PILL_POLL_MS);
  await h.flush();
  assert.equal(active().length, 0);
  layout.set({ ...hidden, tabs: shown.tabs });
  assert.equal(active()[0]?.button.label, "Progress", "hiding Explorer restores the pill even if its tab remains open");
  layout.set(shown);
  layout.set({ ...shown, panes: [{ ...shown.panes[0], activeTabId: "files" }] });
  assert.equal(active()[0]?.button.label, "Progress", "switching to another Explorer tab restores the pill");
  layout.set(shown);
  h.responses["progress.attention"] = openRun(true, 2);
  await h.tick(PILL_POLL_MS);
  await h.flush();
  assert.equal(active()[0]?.button.label, "2 questions", "attention is shown even with Progress visible");
  h.responses["progress.attention"] = attentionWith(0, 0);
  await h.tick(PILL_POLL_MS);
  await h.flush();
  layout.set(hidden);
  assert.equal(active().length, 0, "a finished run does not restore the ordinary pill");
  stop();
  assert.equal(layout.listenerCount, 0);
});

test("layout visibility is per workspace, survives stale polls, and releases unused subscriptions", async () => {
  const h = clientHarness(directory);
  const { contributePills, PILL_POLL_MS } = h.load("client/pills.tsx");
  h.responses["progress.attention"] = openRun(true);
  const layout = h.client.workspaceLayout("w");
  const hidden = layout.get();
  const shown = {
    ...hidden,
    explorer: { visible: true },
    panes: [{ id: "explorer", kind: "explorer", tabIds: ["p"], activeTabId: "p" }],
    tabs: [{ id: "p", paneId: "explorer", panelId: "progress/progress" }],
  };
  layout.set(shown);
  const stop = contributePills(h.client);
  h.agents.bootstrap([
    { agent: { id: "a", workspaceId: "w" } },
    { agent: { id: "b", workspaceId: "w" } },
    { agent: { id: "c", workspaceId: "other" } },
  ]);
  h.workspaces.bootstrap([
    { id: "w", projectRootPath: "/w" },
    { id: "other", projectRootPath: "/other" },
  ]);
  await h.flush();
  const active = () => h.registrations.filter((entry) => !entry.removed).map((entry) => (entry as typeof entry & { agentId: string }).agentId).sort();
  assert.deepEqual(active(), ["c"], "initial snapshot hides only this workspace's pill");
  assert.equal(layout.listenerCount, 1, "two agents share one layout subscription");
  let finishPoll: (result: unknown) => void = () => {};
  h.responses["progress.attention"] = new Promise((resolve) => { finishPoll = resolve; });
  await h.tick(PILL_POLL_MS);
  layout.set(hidden);
  assert.deepEqual(active(), ["a", "b", "c"], "closing the tab restores pills without waiting for a poll");
  finishPoll(openRun(true));
  await h.flush();
  assert.deepEqual(active(), ["a", "b", "c"], "a late historical marker cannot suppress the restored pills");
  layout.set({ ...shown, tabs: [{ ...shown.tabs[0], panelId: "another-plugin/progress" }] });
  assert.deepEqual(active(), ["a", "b", "c"], "another plugin's identically named panel is not Progress");
  layout.set(shown);
  assert.deepEqual(active(), ["c"]);
  h.agents.update({ kind: "remove", agentId: "a" });
  assert.equal(layout.listenerCount, 1);
  h.agents.update({ kind: "remove", agentId: "b" });
  assert.equal(layout.listenerCount, 0, "last agent removal releases the layout");
  h.agents.reconnect([{ agent: { id: "a", workspaceId: "w" } }]);
  assert.equal(layout.listenerCount, 1);
  assert.equal(h.client.workspaceLayout("other").listenerCount, 0);
  h.workspaces.reconnect([]);
  assert.equal(layout.listenerCount, 0, "workspace removal on reconnect releases the layout");
  assert.deepEqual(active(), []);
  stop();
  assert.equal(h.timers.size, 0);
});

for (const os of ["ios", "android"]) test(`on ${os}, an open run keeps a Progress pill that opens the panel in Explorer`, async () => {
  const h = clientHarness(directory, { "react-native": { Platform: { OS: os } } });
  const { contributePills } = h.load("client/pills.tsx");
  h.responses["progress.attention"] = attentionWith(0, 0, { open: true, panelOpened: true });
  const stop = contributePills(h.client);
  h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }]);
  h.workspaces.bootstrap([{ id: "w", workspaceDirectory: "/w", projectRootPath: "/w" }]);
  await h.flush();
  const active = () => h.registrations.filter((entry) => !entry.removed) as unknown as Array<{ button: any }>;
  assert.equal(active()[0]?.button.label, "Progress", "shown even after the panel has been opened");
  active()[0].button.behavior.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(h.openedPanels)), [{ id: "progress", workspaceId: "w", location: "explorer" }]);
  stop();
});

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
