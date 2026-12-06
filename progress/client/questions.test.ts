import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));

type Element = { type: unknown; props: Record<string, any> };

const URL_TEXT = "https://example.com/authorize";

// Expands every function component in a tree, leaving host elements and the mocked "Markdown" and "Text" as they are.
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== "object") return node;
  const element = node as Element;
  if (typeof element.type === "function") return expand((element.type as (props: unknown) => unknown)(element.props));
  return { ...element, props: { ...element.props, children: expand(element.props?.children) } };
}

function collect(node: unknown, type: unknown, found: Element[] = []): Element[] {
  if (Array.isArray(node)) node.forEach((child) => collect(child, type, found));
  else if (node && typeof node === "object") {
    const element = node as Element;
    if (element.type === type) found.push(element);
    collect(element.props?.children, type, found);
  }
  return found;
}

function text(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return node && typeof node === "object" ? text((node as Element).props?.children) : "";
}

function AnimatedValue() {}

function questionHarness(platform = "web", agent: { workspaceId: string } | null = null, locale = "en") {
  let messages: unknown;
  const h = clientHarness(directory, {
    react: {
      ...React,
      useContext: () => ({ locale, messages }),
      useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, () => {}],
      useRef: (initial: unknown) => ({ current: initial }),
      useEffect() {},
    },
    "@tanstack/react-query": { useQueryClient: () => ({}) },
    "@getpaseo/plugin/client": {
      useRpc: () => async () => ({}),
      useAgent: (_id: string, select: (snapshot: unknown) => unknown) => (agent ? select(agent) : null),
    },
    "react-native": {
      Platform: { OS: platform },
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => false },
      Easing: { out: (f: unknown) => f, quad: () => 0, cubic: () => 0, bezier: () => () => 0 },
      Animated: { Value: AnimatedValue, timing: () => ({ start() {} }), loop: () => ({ start() {} }), View: "View" },
    },
    "@getpaseo/plugin/client/ui": { Icon: () => null, Markdown: "Markdown", useToast: () => ({}), copyText: async () => {} },
  });
  messages = h.load("client/i18n.ts").messagesFor(locale);
  const colors = new Proxy({}, { get: () => "#112233" }); // every theme color, one hex
  return { h, colors };
}

function renderQuestion(question: Record<string, unknown>, platform = "web", agent: { workspaceId: string } | null = null) {
  const { h, colors } = questionHarness(platform, agent);
  const { QuestionView } = h.load("client/questions.tsx");
  return expand(
    QuestionView({
      colors,
      question,
      now: Date.parse("2026-11-06T12:00:00Z"),
      root: "/repo",
      workspaceId: "w",
      onCopy() {},
      onSent() {},
      onOpenAttachment() {},
    }),
  );
}

const question = {
  id: "Q1",
  title: "Sign in",
  question: `Open ${URL_TEXT} to continue`,
  options: [{ letter: "A", label: `Use ${URL_TEXT}/a`, consequence: "Then reload" }],
  recommended: "A",
  state: "waiting",
  background: `Why: sign in at ${URL_TEXT}/background first`,
  files: [],
  askedAt: "2026-11-06T11:00:00Z",
};

test("a question's text and background are drawn with Paseo's Markdown, so a URL in either is a link", () => {
  const tree = renderQuestion(question);
  const drawn = collect(tree, "Markdown").map((element) => text(element));
  assert.ok(drawn.includes(`Open ${URL_TEXT} to continue`), `the question text is not drawn with Markdown: ${JSON.stringify(drawn)}`);
  assert.ok(drawn.includes(`Why: sign in at ${URL_TEXT}/background first`), `the background is not drawn with Markdown: ${JSON.stringify(drawn)}`);
  const plain = collect(tree, "Text")
    .filter((element) => !element.props.selectable)
    .map((element) => text(element));
  assert.ok(!plain.some((value) => value.includes(URL_TEXT + " to continue")), "the question text is also in plain, unselectable Text");
});

test("a question without a background draws no empty Markdown", () => {
  const drawn = collect(renderQuestion({ ...question, background: undefined }), "Markdown").map((element) => text(element));
  assert.deepEqual(drawn, [`Open ${URL_TEXT} to continue`]);
});

test("the text on the question card can be selected: the options' labels and consequences too", () => {
  const texts = collect(renderQuestion(question), "Text");
  for (const wanted of [`Use ${URL_TEXT}/a`, "Then reload"]) {
    const found = texts.find((element) => text(element).includes(wanted));
    assert.ok(found, `no Text carries ${wanted}`);
    assert.equal(found.props.selectable, true, `${wanted} is not selectable`);
  }
});

test("an HTML file on a question links to its full path, so pressing it opens Paseo's preview in a tab on desktop and phones", () => {
  for (const platform of ["web", "ios", "android"]) {
    const tree = renderQuestion({ ...question, files: [{ path: "report/index.html" }, { path: "notes.md" }] }, platform);
    const targets = collect(tree, "Markdown")
      .map((element) => /^\[[^\]]*\]\((\/repo\/[^)]*)\)$/.exec(String(element.props.children))?.[1])
      .filter(Boolean);
    assert.deepEqual(targets, ["/repo/report/index.html"], platform);
  }
});

function buttons(tree: unknown): string[] {
  const labels: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const { props } = node as Element;
    if (props?.accessibilityRole === "button" && props.accessibilityLabel) labels.push(props.accessibilityLabel);
    walk(props?.children);
  };
  walk(tree);
  return [...new Set(labels)];
}

const COPY = "Copy Q1 A for your agent";
const SEND = "Send Q1 A to your agent";

test("a choice can be sent to the agent in this workspace that asked, and still copied", () => {
  assert.deepEqual(buttons(renderQuestion({ ...question, agentId: "a1" }, "web", { workspaceId: "w" })), [SEND, COPY]);
});

test("without an agent to send to, a choice has only Copy", () => {
  assert.deepEqual(buttons(renderQuestion(question, "web", { workspaceId: "w" })), [COPY], "asked outside Paseo");
  assert.deepEqual(buttons(renderQuestion({ ...question, agentId: "a1" })), [COPY], "an agent Paseo doesn't know");
  assert.deepEqual(buttons(renderQuestion({ ...question, agentId: "a1" }, "web", { workspaceId: "elsewhere" })), [COPY], "an agent in another workspace");
  assert.deepEqual(buttons(renderQuestion({ ...question, id: "Q1 now push", agentId: "a1" }, "web", { workspaceId: "w" })), [
    "Copy Q1 now push A for your agent",
  ]);
});

const choiceState = (given: string) =>
  buttons(renderQuestion({ ...question, agentId: "a1", given: { answer: { choice: "A" }, state: given } }, "web", { workspaceId: "w" }));

test("a choice that went out or waits can't be pressed again, and one held back can", () => {
  assert.deepEqual(choiceState("sent"), ["Q1 A: Sent", COPY]);
  assert.deepEqual(choiceState("queued"), ["Q1 A: Queued", COPY, "Send your answer to Q1 now", "Discard your answer to Q1"]);
  assert.deepEqual(choiceState("held"), [SEND, COPY, "Send your answer to Q1 now", "Discard your answer to Q1"]);
});

test("answer history attributes choices and wording to the agent, including old records without a source", () => {
  const at = "2026-11-06T11:30:00Z";
  const base = { ...question, title: "Color", question: "Which color?", background: undefined, ticketId: "T01", options: [{ letter: "A", label: "Blue" }] };
  const records = [
    { ...base, answer: { choice: "A", words: "Use blue", at } },
    { ...base, id: "Q2", answer: { source: "agent-recorded", choice: "Sea green", words: "A softer shade", at } },
  ];
  for (const record of records) {
    const detail = text(renderQuestion(record));
    assert.ok(detail.includes(`Agent-recorded answer: ${record.answer.choice}`), detail);
    assert.ok(detail.includes(`Recorded wording: ${record.answer.words}`), detail);
    assert.ok(detail.includes("not confirmation from the user"), detail);
    assert.doesNotMatch(detail, /Your answer/);
  }
  const context = { workspaceId: "w", workspaceDirectory: "/repo" };
  const now = Date.parse(at);
  for (const [locale, prefix] of [["en", "Agent-recorded answer: "], ["es", "Respuesta registrada por el agente: "], ["ko", "에이전트가 기록한 답변: "], ["zh-CN", "智能体记录的回答："]]) {
    const { h, colors } = questionHarness("web", null, locale);
    const { AnsweredQuestionsList } = h.load("client/questions.tsx");
    const { TicketStoryView } = h.load("client/ticket-dialog.tsx");
    const { TabStrip } = h.load("client/tabs.tsx");
    const { PressableRow } = h.load("client/row.tsx");
    const list = AnsweredQuestionsList({ colors, questions: records, now, context });
    const story = TicketStoryView({ colors, dashboard: { questions: { open: [], answered: records }, activity: [], deliverables: [] }, ticket: { id: "T01", history: [], estimateMin: 10 }, now, context });
    const tab = collect(story, TabStrip)[0].props.tabs.find((entry: { id: string }) => entry.id === "questions");
    for (const surface of [list, tab.content]) {
      const rows = collect(surface, PressableRow).map((row) => text(expand(row.props.children)));
      assert.ok(rows[0].includes(`${prefix}A Blue`), rows[0]);
      assert.ok(rows[1].includes(`${prefix}Sea green`), rows[1]);
    }
  }
});

test("an answered question has no Send or Copy", () => {
  const answer = { choice: "A", at: "2026-11-06T11:30:00Z" };
  assert.deepEqual(buttons(renderQuestion({ ...question, agentId: "a1", answer }, "web", { workspaceId: "w" })), []);
});
