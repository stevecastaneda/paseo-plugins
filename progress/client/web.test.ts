import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";

const directory = fileURLToPath(new URL("..", import.meta.url));

function hooks(cleanups: Array<() => void> = [], values: unknown[] = []) {
  return { ...React,
    useState: (initial: unknown) => [initial, (value: unknown) => values.push(value)],
    useEffect(effect: () => void | (() => void)) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); },
  };
}

test("native media and focus seams never touch browser APIs or request pieces", async () => {
  for (const platform of ["ios", "android"]) {
    const forbidden = () => assert.fail(`${platform} touched a browser API`);
    const unavailable = new Proxy({}, { get: forbidden });
    const h = clientHarness(directory, {
      react: hooks(),
      "react-native": { Platform: { OS: platform }, View: "View" },
      "@getpaseo/plugin/client/ui": { DocumentFrame: () => assert.fail("native blob viewer") },
    }, { document: unavailable, URL: unavailable, atob: forbidden, Blob: forbidden, addEventListener: forbidden, removeEventListener: forbidden });
    const web = h.load("client/web.ts");
    assert.equal(web.supportsMediaBlobs(), false);
    assert.equal(web.decodePiece("AA==").length, 0);
    assert.equal(web.createFileBlob([], "application/pdf"), null);
    assert.equal(web.createObjectUrl({ size: 1 }), null);
    web.revokeObjectUrl("blob:fixture");
    assert.equal(await web.videoRatio({ size: 1 }), null);
    assert.equal(web.videoElement("blob:fixture", "Fixture"), null);
    web.focusWithoutScroll(unavailable);
    assert.equal(web.makeInert(unavailable), undefined);
    assert.equal(web.activeElementLabel(), null);
    assert.equal(web.listenToArrowKeys(forbidden), undefined);
    const { loadPieces, useObjectUrl } = h.load("client/pieces.ts");
    assert.equal(await loadPieces({ bytes: 1, mimeType: "application/pdf", readPiece: forbidden, onProgress: forbidden }), null);
    assert.equal(useObjectUrl({ size: 1 }), null);
    const player = h.load("client/video.tsx").VideoPlayer({ blob: { size: 1 }, label: "Fixture", style: {} });
    const frame = h.load("client/pdf.tsx").PdfFrame({ blob: { size: 1 }, style: {} });
    assert.equal(player.type, "View");
    assert.equal(player.props.children, null);
    assert.equal(frame.type, "View");
    assert.equal(frame.props.children, null);
  }
});

test("web blob URLs are created and released by the object URL hook", async () => {
  const cleanups: Array<() => void> = [];
  const values: unknown[] = [];
  const created: unknown[] = [];
  const revoked: string[] = [];
  const h = clientHarness(directory, { react: hooks(cleanups, values) }, {
    atob, Blob,
    URL: { createObjectURL: (blob: unknown) => { created.push(blob); return "blob:fixture"; }, revokeObjectURL: (url: string) => revoked.push(url) },
  });
  const { createFileBlob, decodePiece, videoElement } = h.load("client/web.ts");
  const blob = createFileBlob([decodePiece(Buffer.from("Fixture").toString("base64"))], "application/pdf");
  assert.equal(await blob.text(), "Fixture");
  assert.equal(blob.type, "application/pdf");
  h.load("client/pieces.ts").useObjectUrl(blob);
  assert.deepEqual(created, [blob]);
  assert.deepEqual(values, ["blob:fixture"]);
  cleanups.forEach((cleanup) => cleanup());
  assert.deepEqual(revoked, ["blob:fixture"]);
  const video = videoElement("blob:fixture", "Recording");
  assert.equal(video.type, "video");
  assert.equal(video.props.src, "blob:fixture");
  assert.equal(video.props.controls, true);
  assert.equal(video.props.playsInline, true);
  assert.equal(video.props["aria-label"], "Recording");
});

test("web gallery keys respect editing and video controls and remove their listener", () => {
  let listener: ((event: any) => void) | undefined;
  let removed: unknown;
  const h = clientHarness(directory, {}, {
    addEventListener: (type: string, callback: (event: any) => void) => { assert.equal(type, "keydown"); listener = callback; },
    removeEventListener: (type: string, callback: unknown) => { assert.equal(type, "keydown"); removed = callback; },
  });
  const steps: number[] = [];
  const cleanup = h.load("client/web.ts").listenToArrowKeys((step: number) => steps.push(step));
  let prevented = 0;
  const event = (extra: Record<string, unknown> = {}) => ({ key: "ArrowRight", defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
    target: null, preventDefault: () => prevented++, ...extra });
  for (const extra of [{ key: "Enter" }, { defaultPrevented: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true },
    ...["VIDEO", "INPUT", "TEXTAREA", "SELECT"].map((tagName) => ({ target: { tagName } })), { target: { isContentEditable: true } }]) listener!(event(extra));
  assert.equal(prevented, 0);
  listener!(event({ key: "ArrowLeft" }));
  listener!(event());
  assert.deepEqual(steps, [-1, 1]);
  assert.equal(prevented, 2);
  cleanup();
  assert.equal(removed, listener);
});

test("web focus and inert helpers preserve focus restoration and cleanup", () => {
  const h = clientHarness(directory, {}, { document: { activeElement: { getAttribute: (name: string) => name === "aria-label" ? "Needs you" : null } } });
  const web = h.load("client/web.ts");
  let focused: any;
  const attributes = new Map<string, string>();
  const target = { focus: (options: unknown) => { focused = options; }, setAttribute: (name: string, value: string) => attributes.set(name, value), removeAttribute: (name: string) => attributes.delete(name) };
  web.focusWithoutScroll(target);
  assert.equal(focused.preventScroll, true);
  const cleanup = web.makeInert(target);
  assert.equal(attributes.get("inert"), "");
  cleanup();
  assert.equal(attributes.has("inert"), false);
  assert.equal(web.activeElementLabel(), "Needs you");
});

test("web video sizing cleans up URLs, listeners and timeout on metadata, error or timeout", async () => {
  for (const outcome of ["loadedmetadata", "error", "timeout"]) {
    const listeners = new Map<string, () => void>();
    const revoked: string[] = [];
    const video = { preload: "", src: "", videoWidth: 1920, videoHeight: 1080,
      addEventListener: (type: string, callback: () => void) => listeners.set(type, callback), removeEventListener: (type: string) => listeners.delete(type) };
    const h = clientHarness(directory, {}, {
      document: { createElement: (tag: string) => { assert.equal(tag, "video"); return video; } },
      URL: { createObjectURL: () => "blob:fixture", revokeObjectURL: (url: string) => revoked.push(url) },
    });
    const ratio = h.load("client/video.tsx").videoRatio({ size: 1 });
    assert.equal(video.preload, "metadata");
    assert.equal(video.src, "blob:fixture");
    if (outcome === "timeout") for (const timer of h.timers.values()) timer.callback();
    else listeners.get(outcome)!();
    assert.equal(await ratio, outcome === "loadedmetadata" ? 1920 / 1080 : null);
    assert.equal(video.src, "");
    assert.equal(listeners.size, 0);
    assert.equal(h.timers.size, 0);
    assert.deepEqual(revoked, ["blob:fixture"]);
  }
});
