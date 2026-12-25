import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { existsSync } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import nodePath, { delimiter, dirname, join, relative, resolve } from "node:path";
import {
  findAttachment,
  type FolderEntry,
  imageMimeType,
  isPieced,
  opensOnHost,
  type PiecedKind,
  previewKind,
  splitRef,
  textFormat,
  videoMimeType,
} from "../shared/attachments.ts";
import { prepareMarkdown, previewText } from "../shared/markdown.ts";
import { readProgress } from "./progress-file.ts";
import { type DashboardAt, outside, panelDashboardAt } from "./paths.ts";
import { openToRead, runProgram } from "./system.ts";

export type Opener = (path: string) => Promise<void>;

// The command that opens `path` on this host: like a double-click, except
// plain-text files go to the default browser (`browser` is its bundle id): the
// Mac's default app for them is often an editor, or one that closes straight
// away. The browser shows them as text.
export function openCommand(path: string, platform: NodeJS.Platform, browser: string | null): [string, string[]] {
  if (platform === "win32") {
    // Explorer splits its command line at commas, so "run.bat,x.png" could run run.bat.
    if (path.includes(",")) throw new Error(`Windows can't safely open a path with a comma in it: ${path}`);
    return ["explorer", [path]];
  }
  if (platform !== "darwin") return ["xdg-open", [path]];
  const toBrowser = previewKind(path) === "text";
  return toBrowser ? ["open", ["-b", browser ?? "com.apple.Safari", path]] : ["open", [path]];
}

// The default browser from Launch Services, e.g. "com.google.chrome".
async function defaultBrowser(): Promise<string | null> {
  try {
    const plist = join(homedir(), "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist");
    const { stdout } = await runProgram("plutil", ["-convert", "json", "-o", "-", plist]);
    const handlers = (JSON.parse(stdout).LSHandlers ?? []) as Array<{ LSHandlerURLScheme?: string; LSHandlerRoleAll?: string }>;
    return handlers.find((handler) => handler.LSHandlerURLScheme === "https")?.LSHandlerRoleAll ?? null;
  } catch {
    return null;
  }
}

export function canOpenFiles(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean {
  if (platform === "darwin" || platform === "win32") return true;
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return false;
  return (env.PATH ?? "").split(delimiter).some((directory) => directory && existsSync(join(directory, "xdg-open")));
}

export function hostOpener(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Opener {
  return async (path) => {
    if (!canOpenFiles(platform, env)) throw new Error(`Can't open files on ${hostname()}`);
    const browser = platform === "darwin" ? await defaultBrowser() : null;
    const [command, args] = openCommand(path, platform, browser);
    await runProgram(command, args);
  };
}

// The panel explains this refusal instead of showing the message, so it's told apart.
class OutsideWorktree extends Error {}

// A deliverable or question attachment the agent recorded, found by reference,
// so the panel can never reach an arbitrary path. Only files inside the
// worktree resolve.
async function resolveAttachment(at: DashboardAt, ref: string, verb: string): Promise<{ path: string; realTarget: string; worktree: string }> {
  const { base, inner } = splitRef(ref);
  const worktree = at.root;
  const { dashboard } = await readProgress(at);
  const folder = findAttachment(dashboard, base)?.path;
  if (!folder) throw new Error(`No local ${base.startsWith("Q") ? "attachment" : "deliverable"} ${base} in this worktree.`);
  const path = inner ? join(folder, inner) : folder;
  if (outside(relative(resolve(worktree, folder), resolve(worktree, path)))) throw new Error(`${path} is outside ${folder}, so it was not ${verb}.`);
  const realRoot = await realpath(worktree);
  const realTarget = await realpath(resolve(realRoot, path)).catch(() => null);
  if (!realTarget) throw new Error(`${path} no longer exists.`);
  const inside = relative(realRoot, realTarget);
  if (outside(inside)) throw new OutsideWorktree(`${path} is outside this worktree, so it was not ${verb}.`);
  return { path, realTarget, worktree };
}

// The real file is checked, not the name the agent recorded, so a link named
// like a picture can't hand a script to the default app.
export async function openDeliverable(at: DashboardAt, id: string, opener: Opener): Promise<{ opened: string }> {
  const { path, realTarget } = await resolveAttachment(at, id, "opened");
  if (!(await stat(realTarget)).isFile() || !opensOnHost(realTarget))
    throw new Error(`Progress opens only images, video, audio, PDFs and text files, not ${path}`);
  await opener(realTarget);
  return { opened: realTarget };
}

// Large enough for full-page screenshots; the image travels over the socket.
export const MAX_PREVIEW_BYTES = 10 * 1024 * 1024;

// Text past this is cut off in the preview; the full file is a click away.
export const MAX_PREVIEW_TEXT_BYTES = 256 * 1024;

export const PIECED_LIMIT_BYTES: Record<PiecedKind, number> = {
  video: 200 * 1024 * 1024,
  pdf: 100 * 1024 * 1024,
};

// Small enough that one piece doesn't hold up the agent output sharing the socket.
export const PIECE_BYTES = 4 * 1024 * 1024;

export const MAX_FOLDER_ENTRIES = 500;

export type Preview =
  | { kind: "image"; dataUri: string; bytes: number }
  | { kind: "video"; mimeType: string; bytes: number }
  | { kind: "pdf"; bytes: number }
  | { kind: "text"; text: string; bytes: number; truncated: boolean }
  | { kind: "markdown"; markdown: string; bytes: number; truncated: boolean }
  | { kind: "folder"; entries: FolderEntry[]; truncated: boolean }
  | { kind: "outside" };

export async function previewDeliverable(at: DashboardAt, id: string): Promise<Preview> {
  const resolved = await resolveAttachment(at, id, "previewed").catch((error: unknown) => {
    if (error instanceof OutsideWorktree) return null;
    throw error;
  });
  if (!resolved) return { kind: "outside" };
  const { path, realTarget, worktree } = resolved;
  const stats = await stat(realTarget);
  if (stats.isDirectory()) return { kind: "folder", ...(await listFolder(realTarget)) };
  const notAFile = new Error(`${path} isn't a file, so it can't be previewed.`);
  if (!stats.isFile()) throw notAFile;
  // A page opens in Paseo's own preview, in a tab.
  const kind = previewKind(realTarget);
  if (!kind || kind === "html") throw new Error(`${path} isn't an image, video, PDF or text file, so it can't be previewed.`);
  const { size } = stats;
  if (isPieced(kind)) {
    if (size > PIECED_LIMIT_BYTES[kind]) throw new Error(tooLarge(path, size));
    return kind === "video" ? { kind, mimeType: videoMimeType(realTarget)!, bytes: size } : { kind, bytes: size };
  }
  if (kind !== "text" && size > MAX_PREVIEW_BYTES) throw new Error(tooLarge(path, size));
  const file = await openToRead(realTarget);
  if (!file) throw notAFile;
  try {
    if (kind !== "text") {
      const data = await file.readFile();
      return { kind, dataUri: `data:${imageMimeType(realTarget)};base64,${data.toString("base64")}`, bytes: size };
    }
    // Read only what's shown, so a huge log doesn't load whole.
    const { buffer, bytesRead } = await file.read({ buffer: Buffer.alloc(Math.min(size, MAX_PREVIEW_TEXT_BYTES)), position: 0 });
    const bytes = buffer.subarray(0, bytesRead);
    const truncated = size > MAX_PREVIEW_TEXT_BYTES;
    if (textFormat(realTarget) === "plain") return { kind, text: previewText(bytes, truncated), bytes: size, truncated };
    const where = { root: worktree, folder: dirname(resolve(worktree, path)), path: nodePath };
    return { kind: "markdown", markdown: prepareMarkdown(bytes, truncated, where), bytes: size, truncated };
  } finally {
    await file.close();
  }
}

async function listFolder(target: string): Promise<{ entries: FolderEntry[]; truncated: boolean }> {
  const entries: FolderEntry[] = [];
  for (const entry of await readdir(target, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const linkedFolder = entry.isSymbolicLink() && (await stat(join(target, entry.name)).catch(() => null))?.isDirectory();
    entries.push({ name: entry.name, folder: entry.isDirectory() || Boolean(linkedFolder) });
  }
  entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  return { entries: entries.slice(0, MAX_FOLDER_ENTRIES), truncated: entries.length > MAX_FOLDER_ENTRIES };
}

function tooLarge(path: string, size: number): string {
  return `${path} is ${Math.round(size / 1024 / 1024)} MB, too large to preview.`;
}

// A file Open would hand to the default app, sent whole to another computer
// (the desktop or web app connected through Paseo's relay) instead.
export const DOWNLOAD_LIMIT_BYTES = 200 * 1024 * 1024;

// A piece of a video or PDF for the preview, or of any file Open would open,
// for Open from another computer.
export async function readDeliverablePiece(at: DashboardAt, id: string, offset: number): Promise<{ data: string; bytes: number }> {
  const { path, realTarget } = await resolveAttachment(at, id, "previewed");
  const kind = previewKind(realTarget);
  const refused = new Error(`Progress opens only images, video, audio, PDFs and text files, not ${path}`);
  if (!isPieced(kind) && !opensOnHost(realTarget)) throw refused;
  const file = await openToRead(realTarget);
  if (!file) throw refused;
  try {
    const { size } = await file.stat();
    // The preview refuses a video or PDF over its own limit before asking for any
    // piece, so this limit is the one for Open from another computer.
    if (size > DOWNLOAD_LIMIT_BYTES) throw new Error(`${path} is ${Math.round(size / 1024 / 1024)} MB, too large to download.`);
    const length = Math.max(0, Math.min(PIECE_BYTES, size - offset));
    if (!length) return { data: "", bytes: size };
    const { buffer, bytesRead } = await file.read({ buffer: Buffer.alloc(length), position: offset });
    return { data: buffer.subarray(0, bytesRead).toString("base64"), bytes: size };
  } finally {
    await file.close();
  }
}

export async function handlePreviewDeliverable(input: { workspaceId: string; workspaceDirectory: string; ref: string }, _context: PluginHandlerContext) {
  return previewDeliverable(panelDashboardAt(input), input.ref);
}

export async function handleReadDeliverablePiece(
  input: { workspaceId: string; workspaceDirectory: string; ref: string; offset: number },
  _context: PluginHandlerContext,
) {
  return readDeliverablePiece(panelDashboardAt(input), input.ref, input.offset);
}

export async function handleOpenDeliverable(input: { workspaceId: string; workspaceDirectory: string; ref: string }, _context: PluginHandlerContext) {
  return openDeliverable(panelDashboardAt(input), input.ref, hostOpener(process.platform, process.env));
}

// The host's computer name, written the way the Paseo desktop app gives its own
// to the page (paseoDesktop.deviceName), so a client can tell it's on another computer.
export function deviceName(name = hostname()): string {
  return (
    name
      .replace(/\.local$/i, "")
      .trim()
      .slice(0, 120) || "Desktop"
  );
}

export async function handleCanOpenOnHost(_input: { workspaceId: string; workspaceDirectory: string }, _context: PluginHandlerContext) {
  return { canOpen: canOpenFiles(process.platform, process.env), device: deviceName() };
}
