import React from "react";
import { Platform } from "react-native";

export type FileBlob = { readonly size: number };

type KeyEvent = {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
  preventDefault(): void;
};

interface VideoElement {
  preload: string;
  src: string;
  videoWidth: number;
  videoHeight: number;
  addEventListener(type: "loadedmetadata" | "error", listener: () => void): void;
  removeEventListener(type: "loadedmetadata" | "error", listener: () => void): void;
}

// Keep browser types local instead of adding DOM typings to the native bundle.
const browser = globalThis as unknown as {
  atob(data: string): string;
  Blob: new (parts: Uint8Array[], options: { type: string }) => FileBlob;
  URL: { createObjectURL(blob: FileBlob): string; revokeObjectURL(url: string): void };
  document?: {
    createElement(tag: "video"): VideoElement;
    activeElement: { getAttribute(name: string): string | null } | null;
  };
  addEventListener(type: "keydown", listener: (event: KeyEvent) => void): void;
  removeEventListener(type: "keydown", listener: (event: KeyEvent) => void): void;
};

export function supportsMediaBlobs(): boolean {
  return Platform.OS === "web";
}

export function decodePiece(data: string): Uint8Array {
  if (Platform.OS !== "web") return new Uint8Array();
  const binary = browser.atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function createFileBlob(parts: Uint8Array[], mimeType: string): FileBlob | null {
  if (Platform.OS !== "web") return null;
  return new browser.Blob(parts, { type: mimeType });
}

export function createObjectUrl(blob: FileBlob | null): string | null {
  if (Platform.OS !== "web" || !blob) return null;
  return browser.URL.createObjectURL(blob);
}

export function revokeObjectUrl(url: string): void {
  if (Platform.OS !== "web") return;
  browser.URL.revokeObjectURL(url);
}

// Reads metadata without playing. A decoder failure still leaves the player usable.
export async function videoRatio(blob: FileBlob | null): Promise<number | null> {
  if (Platform.OS !== "web" || !blob || !browser.document) return null;
  const video = browser.document.createElement("video");
  const url = createObjectUrl(blob)!;
  let stopListening: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<number | null>((resolve) => {
      timeout = setTimeout(() => resolve(null), 5_000);
      const onMetadata = () => resolve(video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : null);
      const onError = () => resolve(null);
      stopListening = () => {
        video.removeEventListener("loadedmetadata", onMetadata);
        video.removeEventListener("error", onError);
      };
      video.addEventListener("loadedmetadata", onMetadata);
      video.addEventListener("error", onError);
      video.preload = "metadata";
      video.src = url;
    });
  } finally {
    clearTimeout(timeout);
    stopListening?.();
    video.src = "";
    revokeObjectUrl(url);
  }
}

export function videoElement(url: string | null, label: string): React.ReactElement | null {
  if (Platform.OS !== "web" || !url) return null;
  return React.createElement("video", {
    src: url, controls: true, playsInline: true, "aria-label": label,
    style: { width: "100%", height: "100%", display: "block", objectFit: "contain" },
  });
}

export function focusWithoutScroll(target: unknown): void {
  if (Platform.OS !== "web") return;
  (target as { focus?(options: { preventScroll: boolean }): void } | null)?.focus?.({ preventScroll: true });
}

export function makeInert(target: unknown): (() => void) | undefined {
  if (Platform.OS !== "web") return;
  const element = target as { setAttribute?(name: string, value: string): void; removeAttribute?(name: string): void } | null;
  element?.setAttribute?.("inert", "");
  return () => element?.removeAttribute?.("inert");
}

export function activeElementLabel(): string | null {
  if (Platform.OS !== "web") return null;
  return browser.document?.activeElement?.getAttribute("aria-label") ?? null;
}

// Do not steal arrow keys from text fields, editable text, or video controls.
export function listenToArrowKeys(onStep: (offset: number) => void): (() => void) | undefined {
  if (Platform.OS !== "web") return;
  const onKeyDown = (event: KeyEvent) => {
    const offset = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!offset || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (/^(VIDEO|INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName ?? "") || event.target?.isContentEditable) return;
    event.preventDefault();
    onStep(offset);
  };
  browser.addEventListener("keydown", onKeyDown);
  return () => browser.removeEventListener("keydown", onKeyDown);
}
