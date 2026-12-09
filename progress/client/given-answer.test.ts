import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));

type Element = { type: unknown; props: Record<string, any> };

const text = (node: unknown): string =>
  Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" ? text((node as Element).props?.children) : String(node ?? "");

function row(state: string, answer: Record<string, string> = { choice: "B" }) {
  let messages: unknown;
  const h = clientHarness(directory, {
    react: { ...React, useContext: () => ({ locale: "en", messages }) },
    "react-native": { Platform: { OS: "web" }, Text: "Text" },
  });
  messages = h.load("client/i18n.ts").messagesFor("en");
  const { GivenAnswerRow } = h.load("client/given-answer.tsx");
  return text(
    GivenAnswerRow({
      colors: new Proxy({}, { get: () => "#112233" }), // every theme color, one hex
      question: { id: "Q2", askedAt: "2026-11-25T12:00:00Z", given: { answer, state } },
    }),
  );
}

test("an answer that waits shows what it is", () => {
  assert.equal(row("queued"), "Waits for the agent's turn to end: Q2 B");
  assert.equal(row("queued", { words: "Bigger" }), "Waits for the agent's turn to end: Bigger");
});

test("a choice that went out shows on its own button only", () => {
  assert.equal(row("sent"), "");
});

test("the user's own words show until the agent records them", () => {
  assert.equal(row("sent", { words: "Bigger" }), "You sent: Bigger");
});
