import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";
import { clientDevice, downloads, type HostLink, openWorks, sameMachine, SLOW_LINK_MS } from "./host-link.ts";

const directory = fileURLToPath(new URL("..", import.meta.url));

test("only a fast link to a computer of the same name is the same computer", () => {
  const fast: HostLink = { canOpen: true, rttMs: 3, device: "studio" };
  assert.equal(sameMachine(fast, "studio"), true);
  assert.equal(sameMachine(fast, "laptop"), false, "another name is another computer, however fast");
  assert.equal(sameMachine({ ...fast, rttMs: SLOW_LINK_MS + 1 }, "studio"), false, "two computers with one name differ by the relay");
  assert.equal(sameMachine({ canOpen: true, rttMs: 3 }, "studio"), true, "an older host without a name: the round trip decides");
  assert.equal(sameMachine({ ...fast, rttMs: 200 }, null), false, "a browser over the relay");
  assert.equal(sameMachine(fast, null), true, "a browser on a fast link has no name to tell it apart");
  assert.equal(sameMachine(null, "studio"), false, "no answer: not sure, so not here");
});

test("only the desktop and web apps on another computer download", () => {
  const far: HostLink = { canOpen: true, rttMs: 200, device: "studio" };
  assert.equal(downloads(far, "laptop", "web"), true);
  assert.equal(downloads({ ...far, rttMs: 3 }, "studio", "web"), false);
  assert.equal(downloads(far, null, "ios"), false, "the phone apps open it on the host");
  assert.equal(downloads(far, null, "android"), false);
});

test("the preview offers Open wherever it does something", () => {
  const here: HostLink = { canOpen: true, rttMs: 3, device: "studio" };
  assert.equal(openWorks(here, "studio", "web"), true);
  assert.equal(openWorks({ ...here, canOpen: false }, "studio", "web"), false, "a host with no desktop can't open files for itself");
  assert.equal(openWorks({ ...here, canOpen: false }, "laptop", "web"), true, "but another computer can still download from it");
  assert.equal(openWorks({ ...here, rttMs: 200 }, null, "ios"), true, "a phone opens it on the host, as before");
  assert.equal(openWorks({ ...here, rttMs: 200, canOpen: false }, null, "ios"), false, "unless the host can't open files");
  assert.equal(openWorks(undefined, "studio", "web"), false, "not until the host has answered");
});

test("the client's name comes from the desktop app's page", () => {
  assert.equal(clientDevice({ paseoDesktop: { deviceName: "studio" } }), "studio");
  assert.equal(clientDevice({ paseoDesktop: { deviceName: "" } }), null);
  assert.equal(clientDevice({}), null);
});

type Toast = { message: string; variant?: string; error?: boolean };

const PIECE = 4;

function opener({
  platform = "web",
  client = "laptop" as string | null,
  host = "studio",
  delayMs = 0,
  file = new TextEncoder().encode("# Notes\n"),
  fails = false,
  piece = null as null | ((offset: number) => { data: string; bytes: number }),
} = {}) {
  let messages: unknown;
  const calls: Array<{ name: string; input: any }> = [];
  const toasts: Toast[] = [];
  const copied: string[] = [];
  const anchors: Array<{ href: string; download: string; clicked: boolean }> = [];
  const blobs: Blob[] = [];
  const queries: Array<{ queryKey: unknown; staleTime?: number }> = [];
  const answer = (name: string, input: any) => {
    calls.push({ name, input });
    if (name === "progress.host.can-open") return new Promise((resolve) => setTimeout(() => resolve({ canOpen: true, device: host }), delayMs));
    if (name === "progress.deliverable.open") return Promise.resolve({ opened: "/repo/docs/notes.md" });
    if (name === "progress.deliverable.piece") {
      if (fails) return Promise.reject(new Error("docs/notes.md no longer exists."));
      if (piece) return Promise.resolve(piece(input.offset));
      const part = file.subarray(input.offset, input.offset + PIECE);
      return Promise.resolve({ data: Buffer.from(part).toString("base64"), bytes: file.length });
    }
    throw new Error(`unexpected ${name}`);
  };
  const h = clientHarness(
    directory,
    {
      react: { ...React, useContext: () => ({ locale: "en", messages }) },
      "react-native": { Platform: { OS: platform }, View: "View", Text: "Text" },
      "@getpaseo/plugin/client": { useRpc: (contract: { name: string }) => (input: unknown) => answer(contract.name, input) },
      "@getpaseo/plugin/client/ui": {
        useToast: () => ({
          show: (message: string, options?: { variant?: string }) => toasts.push({ message, variant: options?.variant }),
          error: (message: string) => toasts.push({ message, error: true }),
        }),
        copyText: async (text: string) => copied.push(text),
      },
      "@tanstack/react-query": {
        useQueryClient: () => ({
          fetchQuery: (query: { queryKey: unknown; staleTime?: number; queryFn(): unknown }) => {
            queries.push({ queryKey: query.queryKey, staleTime: query.staleTime });
            return query.queryFn();
          },
        }),
      },
    },
    {
      paseoDesktop: client === null ? undefined : { deviceName: client },
      URL: {
        createObjectURL: (blob: Blob) => {
          blobs.push(blob);
          return `blob:${blobs.length}`;
        },
        revokeObjectURL() {},
      },
      document: {
        createElement: () => {
          const anchor = {
            href: "",
            download: "",
            rel: "",
            clicked: false,
            click() {
              anchor.clicked = true;
            },
          };
          anchors.push(anchor);
          return anchor;
        },
      },
    },
  );
  messages = h.load("client/i18n.ts").messagesFor("en");
  const { useAttachmentOpener } = h.load("client/attachments.tsx");
  const open = useAttachmentOpener({ workspaceId: "w", workspaceDirectory: "/repo" });
  return { open, calls, toasts, copied, anchors, blobs, queries, messages: messages as Record<string, any> };
}

const notes = { ref: "D2", title: "Notes", path: "docs/notes.md" };

test("Open from another computer downloads the whole file there and never opens it on the host", async () => {
  const { open, calls, toasts, copied, anchors, blobs, messages } = opener();
  await open.openOnHost(notes);
  assert.ok(!calls.some((call) => call.name === "progress.deliverable.open"));
  assert.deepEqual(
    calls.filter((call) => call.name === "progress.deliverable.piece").map((call) => call.input.offset),
    [0, 4],
    "pieces until the whole file is here",
  );
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].download, "notes.md");
  assert.ok(anchors[0].clicked);
  assert.equal(new TextDecoder().decode(await blobs[0].arrayBuffer()), "# Notes\n");
  assert.deepEqual(toasts.at(-1), { message: messages.downloaded("Notes"), variant: "success" });
  assert.deepEqual(copied, []);
});

test("an empty file downloads as an empty file", async () => {
  const { open, anchors, blobs } = opener({ file: new Uint8Array(0) });
  await open.openOnHost(notes);
  assert.equal(anchors.length, 1);
  assert.equal(blobs[0].size, 0);
});

test("a failed download from another computer says why and copies no host path", async () => {
  const { open, calls, toasts, copied } = opener({ fails: true });
  await open.openOnHost(notes);
  assert.ok(!calls.some((call) => call.name === "progress.deliverable.open"));
  assert.equal(toasts.at(-1)?.error, true);
  assert.match(toasts.at(-1)!.message, /no longer exists/);
  assert.deepEqual(copied, []);
});

test("on the host's own computer Open still hands the file to its default app", async () => {
  const { open, calls, anchors, toasts, messages } = opener({ client: "studio" });
  await open.openOnHost(notes);
  assert.deepEqual({ ...calls.find((call) => call.name === "progress.deliverable.open")?.input }, { workspaceId: "w", workspaceDirectory: "/repo", ref: "D2" });
  assert.equal(anchors.length, 0);
  assert.deepEqual(toasts, [{ message: messages.opened("Notes"), variant: "success" }]);
});

test("a browser on the host's own computer opens the file there too", async () => {
  const { open, calls, anchors } = opener({ client: null });
  await open.openOnHost(notes);
  assert.ok(calls.some((call) => call.name === "progress.deliverable.open"));
  assert.equal(anchors.length, 0);
});

test("two computers with the same name: the relay's round trip keeps Open off the host", async () => {
  const { open, calls, anchors } = opener({ client: "studio", delayMs: SLOW_LINK_MS + 20 });
  await open.openOnHost(notes);
  assert.ok(!calls.some((call) => call.name === "progress.deliverable.open"));
  assert.equal(anchors.length, 1);
});

test("a phone opens the file on the host, as before", async () => {
  const { open, calls, anchors, toasts, messages } = opener({ platform: "ios", client: null, delayMs: SLOW_LINK_MS + 20 });
  await open.openOnHost(notes);
  assert.ok(calls.some((call) => call.name === "progress.deliverable.open"));
  assert.ok(!calls.some((call) => call.name === "progress.deliverable.piece"));
  assert.equal(anchors.length, 0);
  assert.deepEqual(toasts, [{ message: messages.opened("Notes"), variant: "success" }]);
});

test("pressing an audio file on a phone opens it on the host, as before", async () => {
  const { open, calls } = opener({ platform: "android", client: null, delayMs: SLOW_LINK_MS + 20 });
  await open.open({ ref: "D3", title: "Voice", path: "docs/voice.m4a" });
  assert.equal(calls.find((call) => call.name === "progress.deliverable.open")?.input.ref, "D3");
});

test("Open measures the link again when pressed, under the host-link key", async () => {
  const { open, queries } = opener({ client: "studio" });
  await open.openOnHost(notes);
  assert.deepEqual(JSON.parse(JSON.stringify(queries)), [{ queryKey: ["progress", "host-link", "w"], staleTime: 0 }]);
});

test("a second press while the download runs does nothing", async () => {
  const { open, calls, anchors } = opener();
  await Promise.all([open.openOnHost(notes), open.openOnHost(notes)]);
  assert.equal(calls.filter((call) => call.name === "progress.deliverable.piece").length, 2, "one download's two pieces");
  assert.equal(anchors.length, 1);
  await open.openOnHost(notes);
  assert.equal(anchors.length, 2, "once it's done, Open works again");
});

const encoded = (text: string) => Buffer.from(text).toString("base64");

for (const [name, piece] of [
  ["a later piece reports another size", (offset: number) => ({ data: encoded("# No"), bytes: offset ? 9 : 8 })],
  ["a piece comes back empty before the end", (offset: number) => ({ data: offset ? "" : encoded("# No"), bytes: 8 })],
] as const) {
  test(`${name}: the download stops and says the file changed`, async () => {
    const { open, calls, anchors, copied, toasts } = opener({ piece });
    await open.openOnHost(notes);
    assert.equal(calls.filter((call) => call.name === "progress.deliverable.piece").length, 2);
    assert.equal(anchors.length, 0, "nothing downloaded");
    assert.deepEqual(copied, [], "nothing copied");
    assert.equal(toasts.at(-1)?.error, true);
    assert.match(toasts.at(-1)!.message, /changed while it was loading/);
  });
}
