import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));

type Element = { type: unknown; props: Record<string, any> };

// Renders StackedDialog by calling it, with hook state kept between calls by order.
function dialogHarness() {
  const slots: unknown[] = [];
  let slot = 0;
  let messages: unknown;
  const h = clientHarness(directory, {
    react: {
      ...React,
      useState(initial: unknown) {
        const index = slot++;
        if (!(index in slots)) slots[index] = initial;
        return [
          slots[index],
          (next: unknown) => {
            slots[index] = typeof next === "function" ? next(slots[index]) : next;
          },
        ];
      },
      useRef(initial: unknown) {
        const index = slot++;
        if (!(index in slots)) slots[index] = { current: initial };
        return slots[index];
      },
      useEffect() {},
      useContext: () => ({ locale: "en", messages }),
    },
    "@tanstack/react-query": { useQueryClient: () => ({}) },
    "@getpaseo/plugin/client": { useRpc: () => async () => ({}) },
    "@getpaseo/plugin/client/ui": {
      Modal: Object.assign(() => null, { Content: () => null }),
      Icon: () => null,
      useToast: () => ({}),
      copyText: async () => {},
    },
  });
  messages = h.load("client/i18n.ts").messagesFor("en");
  const { StackedDialog } = h.load("client/dialog-stack.tsx");
  const { PreviewContent } = h.load("client/preview.tsx");
  const { TicketStoryView } = h.load("client/ticket-dialog.tsx");
  const { QuestionView } = h.load("client/questions.tsx");
  const find = (node: unknown, type: unknown): Element | undefined => {
    if (!node || typeof node !== "object") return undefined;
    if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
    const element = node as Element;
    return element.type === type ? element : find(element.props?.children, type);
  };
  return (props: Record<string, unknown>) => {
    slot = 0;
    const modal: Element = StackedDialog(props);
    return { modal, preview: find(modal, PreviewContent), ticket: find(modal, TicketStoryView), question: find(modal, QuestionView) };
  };
}

test("ticket, question and folder HTML selections stay in the authorized preview dialog", () => {
  for (const kind of ["ticket", "question", "preview"]) {
    const render = dialogHarness();
    let closed = 0;
    const folder = { ref: "D1", title: "Reports", path: "reports/" };
    const html = { ref: kind === "preview" ? "D1/report.html" : kind === "ticket" ? "T01.source" : "Q1.1", title: "Report", path: "reports/report.html" };
    const props = { colors: {}, now: 0, onClose: () => closed++, context: { workspaceId: "w", workspaceDirectory: "/w" },
      dashboard: { tickets: [{ id: "T01", title: "Ticket" }] }, questions: [{ id: "Q1", title: "Question" }],
      root: kind === "preview" ? { kind, attachment: folder, group: [], fullScreen: false } : { kind, id: kind === "ticket" ? "T01" : "Q1" } };
    const initial = render(props);
    if (kind === "preview") initial.preview!.props.onOpenEntry(html, [html]);
    else (kind === "ticket" ? initial.ticket : initial.question)!.props.onOpenAttachment(html, [html]);
    const selected = render(props).preview!;
    assert.equal(selected.props.attachment.ref, html.ref);
    assert.equal(selected.props.onOpenOnHost, undefined);
    assert.equal(closed, 0);
    selected.props.onBack();
    const back = render(props);
    assert.ok(kind === "ticket" ? back.ticket : kind === "question" ? back.question : back.preview!.props.attachment.ref === "D1");
  }
});

test("Esc leaves a full-screen image for the preview dialog, and a second Esc closes it", () => {
  const render = dialogHarness();
  let closed = 0;
  const shot = { ref: "d1", title: "Home screen", path: "shots/home.png" };
  const props = {
    colors: {},
    now: 0,
    onClose: () => closed++,
    context: { workspaceId: "w", workspaceDirectory: "/w" },
    root: { kind: "preview", attachment: shot, group: [shot], fullScreen: false },
  };

  render(props).preview!.props.onFullScreen(true);
  let { modal, preview } = render(props);
  assert.equal(preview!.props.fullScreen, true);
  assert.equal(modal.props.children.props.scrollable, false, "the dialog's scroll view would hold the image inside the dialog");

  modal.props.onOpenChange(false);
  ({ modal, preview } = render(props));
  assert.equal(closed, 0, "the dialog stays open");
  assert.equal(preview!.props.fullScreen, false);
  assert.equal(preview!.props.leftFullScreen, true, "focus goes back to the Full screen button");
  assert.equal(modal.props.open, true);

  modal.props.onOpenChange(false);
  assert.equal(closed, 1);
});

test("stepping through the gallery keeps full screen for images and drops to the dialog for other files", () => {
  const render = dialogHarness();
  const home = { ref: "d1", title: "Home screen", path: "shots/home.png" };
  const settings = { ref: "d2", title: "Settings", path: "shots/settings.png" };
  const notes = { ref: "d3", title: "Notes", path: "notes.md" };
  const props = {
    colors: {},
    now: 0,
    onClose() {},
    context: { workspaceId: "w", workspaceDirectory: "/w" },
    root: { kind: "preview", attachment: home, group: [home, settings, notes], fullScreen: false },
  };
  render(props).preview!.props.onFullScreen(true);

  render(props).preview!.props.gallery.onSelect(settings);
  assert.equal(render(props).preview!.props.fullScreen, true);
  render(props).preview!.props.gallery.onSelect(notes);
  assert.equal(render(props).preview!.props.fullScreen, false);
});
