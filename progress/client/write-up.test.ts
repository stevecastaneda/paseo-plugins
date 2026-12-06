import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));
type Element = { type: unknown; props: Record<string, any> };

function find(node: unknown, matches: (element: Element) => boolean): Element | undefined {
  if (!node || typeof node !== "object") return undefined;
  if (Array.isArray(node)) return node.map((child) => find(child, matches)).find(Boolean);
  const element = node as Element;
  return matches(element) ? element : find(element.props?.children, matches);
}

test("opening a ticket write-up renders metadata only; selecting its row dispatches the source reference", () => {
  for (const path of ["specs/login.md", "specs/login.txt", "specs/login.html", "specs/login.pdf"]) {
    let messages: unknown;
    const requests: unknown[] = [];
    const selected: unknown[] = [];
    const h = clientHarness(directory, {
      react: { ...React, useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, () => {}], useContext: () => ({ locale: "en", messages }) },
      "react-native": { Platform: { OS: "web" }, View: "View", Text: "Text" },
      "@tanstack/react-query": { useQuery: () => assert.fail("write-up must not query attachment contents") },
      "@getpaseo/plugin/client": { useRpc: () => async (input: unknown) => requests.push(input) },
      "@getpaseo/plugin/client/ui": { Icon: () => null, Markdown: () => assert.fail("no host file reader") },
    });
    messages = h.load("client/i18n.ts").messagesFor("en");
    const { WriteUp } = h.load("client/write-up.tsx");
    const { TicketStoryView } = h.load("client/ticket-dialog.tsx");
    const { AttachmentList } = h.load("client/attachments.tsx");
    const { PressableRow } = h.load("client/row.tsx");
    const source = { ref: "T01.source", title: path, path };
    const story = TicketStoryView({ colors: {}, ticket: { id: "T01", title: "Login", source: { path }, status: "not_started", history: [], estimateMin: 5 },
      dashboard: { questions: { open: [], answered: [] }, activity: [], deliverables: [] }, now: 0, context: { workspaceId: "w", workspaceDirectory: "/w" },
      onOpenAttachment: (attachment: unknown) => selected.push(attachment) });
    const writeUp = find(story, (element) => element.type === WriteUp)!;
    const drawn = WriteUp(writeUp.props);
    const list = find(drawn, (element) => element.type === AttachmentList)!;
    const row = find(AttachmentList(list.props), (element) => element.type === PressableRow)!;
    assert.deepEqual(requests, []);
    assert.deepEqual(selected, []);
    row.props.onPress();
    assert.deepEqual(JSON.parse(JSON.stringify(selected)), [{ ...source, title: path.split("/").at(-1) }]);
    assert.deepEqual(requests, [], "the list dispatches selection, not a pathname read");
  }
});
