import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));
type Element = { type: unknown; props: Record<string, any> };
function collect(node: unknown, found: Element[] = []): Element[] {
  if (Array.isArray(node)) node.forEach((child) => collect(child, found));
  else if (node && typeof node === "object") {
    const element = node as Element;
    found.push(element);
    collect(element.props?.children, found);
  }
  return found;
}

test("deliverable rows never create host file links; explicit local selections use the preview dialog", async () => {
  for (const platform of ["web", "ios", "android"]) {
    for (const path of ["report/index.html", "docs/My spec (v2).pdf", "docs/notes.md"]) {
      let messages: unknown;
      let slot = 0;
      const state: unknown[] = [];
      const requests: unknown[] = [];
      const errors: unknown[] = [];
      const h = clientHarness(directory, {
        react: { ...React, useState(initial: unknown) {
          const index = slot++;
          if (!(index in state)) state[index] = initial;
          return [state[index], (next: unknown) => { state[index] = next; }];
        }, useContext: () => ({ locale: "en", messages }) },
        "react-native": { Platform: { OS: platform }, View: "View", Text: "Text" },
        "@getpaseo/plugin/client": { useRpc: () => async (input: unknown) => requests.push(input), openExternalUrl: () => assert.fail("local files must not open externally") },
        "@getpaseo/plugin/client/ui": { Icon: () => null, Markdown: "Markdown", useToast: () => ({ error: (error: unknown) => errors.push(error) }), copyText: async () => assert.fail("selection is not Copy") },
      });
      messages = h.load("client/i18n.ts").messagesFor("en");
      const { DeliverablesList } = h.load("client/deliverables.tsx");
      const { StackedDialog } = h.load("client/dialog-stack.tsx");
      const { PressableRow } = h.load("client/row.tsx");
      const render = () => {
        slot = 0;
        return collect(DeliverablesList({ colors: {}, now: 0, workspaceId: "w", workspaceDirectory: "/repo", deliverables: [{ id: "D1", title: "Report", path, kind: "file", addedAt: "2026-10-30T00:00:00Z" }] }));
      };
      const initial = render();
      assert.equal(initial.find((e) => e.type === StackedDialog)!.props.root, null);
      assert.deepEqual(requests, []);
      assert.ok(initial.every((e) => e.type !== "Markdown" && !e.props?.href && !e.props?.target && !e.props?.link));
      await initial.find((e) => e.type === PressableRow)!.props.onPress();
      const root = render().find((e) => e.type === StackedDialog)!.props.root;
      if (path.endsWith(".pdf") && platform !== "web") {
        assert.equal(root, null, "unsupported PDF platforms do not fall back to a pathname tab");
        assert.equal(errors.length, 1);
      } else {
        assert.equal(root.kind, "preview");
        assert.equal(root.attachment.ref, "D1");
      }
      assert.deepEqual(requests, [], "the selected dialog alone owns the preview RPC");
    }
  }
});
