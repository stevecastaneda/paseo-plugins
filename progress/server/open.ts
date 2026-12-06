import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { lstat, readdir, realpath } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { findAttachment, type FolderEntry, imageMimeType, isPieced, type PiecedKind, previewKind, splitRef, textFormat, videoMimeType } from "../shared/attachments.ts";
import { previewText } from "../shared/markdown.ts";
import { readProgress } from "./progress-file.ts";
import { type DashboardAt, inGitFolder, outside, panelDashboardAt } from "./paths.ts";
import { openToRead, runProgram } from "./system.ts";

class OutsideWorktree extends Error {}
class PrivateAttachment extends Error {}
const privateAttachment = () => new PrivateAttachment("Progress cannot preview ignored, linked or otherwise private files.");

function checkScope(root: string, target: string) {
  const path = relative(root, target);
  if (outside(path)) throw new OutsideWorktree("The attachment is outside this worktree.");
  if (inGitFolder(path) || (path && path.split(sep).some((part) => !safeName(part)))) throw privateAttachment();
  return path;
}

function safeName(name: string) {
  if (/[\\/\0]/.test(name)) return false;
  // Reject alternate streams, device names and aliases that Win32 normalizes.
  return process.platform !== "win32" || !/[:]|[ .]$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name);
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

async function pathInfo(path: string) {
  return lstat(path, { bigint: true }).catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
}

// Git sees the same real spelling as the filesystem. Do not follow links or
// enter nested checkouts, and reject hardlinked files whose other name is unknown.
async function inspectPath(root: string, path: string) {
  let target = root;
  let info = await pathInfo(root);
  for (const name of path ? path.split(sep) : []) {
    if (!info?.isDirectory()) return null;
    if (!(await readdir(target)).includes(name)) return null;
    target = join(target, name);
    info = await pathInfo(target);
    if (!info) return null;
    if (info.isSymbolicLink() || (info.isDirectory() && await pathInfo(join(target, ".git")))) throw privateAttachment();
  }
  if (!info) return null;
  if (!info.isDirectory() && (!info.isFile() || info.nlink !== 1n)) throw privateAttachment();
  return { target, info };
}

// Use --no-index so a recorded/staged path matching an ignore rule is also
// private. NUL framing preserves exact names; ./ prevents pathspec magic.
async function allowedPaths(root: string, paths: string[]): Promise<Set<string>> {
  const names = paths.map((path) => path ? `./${path.split(sep).join("/")}` : ".");
  let result;
  try {
    result = await runProgram("git", ["-C", root, "check-ignore", "--no-index", "-v", "--non-matching", "-z", "--stdin"], {
      input: names.join("\0") + "\0",
      timeout: 5000,
    }).catch((error: unknown) => {
      if ((error as { code?: unknown }).code !== 1) throw error;
      return error as { stdout: string; stderr: string };
    });
  } catch {
    throw new Error("Progress could not verify Git ignore rules; no attachment was read.");
  }
  const fields = result.stdout.split("\0");
  if (result.stderr || fields.length !== paths.length * 4 + 1 || fields.at(-1) !== "") {
    throw new Error("Progress could not verify Git ignore rules; no attachment was read.");
  }
  const allowed = new Set<string>();
  for (let i = 0; i < paths.length; i++) {
    const pattern = fields[4 * i + 2];
    if (fields[4 * i + 3] !== names[i]) throw new Error("Progress could not verify Git ignore rules; no attachment was read.");
    if (!pattern || pattern.startsWith("!")) allowed.add(paths[i]);
  }
  return allowed;
}

async function resolveAttachment(at: DashboardAt, ref: string) {
  const { base, inner } = splitRef(ref);
  const { dashboard } = await readProgress(at);
  const recorded = findAttachment(dashboard, base)?.path;
  if (!recorded) throw new Error(`No local ${base.startsWith("Q") ? "attachment" : "deliverable"} ${base} in this worktree.`);
  const root = await realpath(at.root);
  const folder = resolve(at.root, recorded);
  const requested = inner ? resolve(folder, inner) : folder;
  if (outside(relative(folder, requested))) throw new OutsideWorktree("The attachment is outside its recorded folder.");
  const path = checkScope(at.root, requested);
  const resolved = await inspectPath(root, path);
  if (!resolved) throw new Error("The attachment no longer exists at that path.");
  if (!(await allowedPaths(root, [path])).has(path)) throw privateAttachment();
  return { ...resolved, root, path };
}

type LocalAttachment = Awaited<ReturnType<typeof resolveAttachment>>;

function sameFile(a: LocalAttachment["info"], b: LocalAttachment["info"]) {
  return a.dev === b.dev && a.ino === b.ino;
}

// The authorized object must be the object actually read. No caller receives a
// path to pass to an independent file reader. Check again after opening, before
// reading any bytes, and then use that handle alone.
async function withFile<T>(attachment: LocalAttachment, read: (file: Awaited<ReturnType<typeof openToRead>>, size: number) => Promise<T>) {
  if (!attachment.info.isFile()) throw privateAttachment();
  const file = await openToRead(attachment.target);
  try {
    const info = await file.stat({ bigint: true });
    const current = await inspectPath(attachment.root, attachment.path);
    if (!info.isFile() || info.nlink !== 1n || !current || !sameFile(info, attachment.info) || !sameFile(info, current.info)) throw privateAttachment();
    return await read(file, Number(info.size));
  } finally {
    await file.close();
  }
}

export const MAX_PREVIEW_BYTES = 10 * 1024 * 1024;
export const MAX_PREVIEW_TEXT_BYTES = 256 * 1024;
export const PIECED_LIMIT_BYTES: Record<PiecedKind, number> = { video: 200 * 1024 * 1024, pdf: 100 * 1024 * 1024 };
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
  const attachment = await resolveAttachment(at, id).catch((error: unknown) => {
    if (error instanceof OutsideWorktree) return null;
    throw error;
  });
  if (!attachment) return { kind: "outside" };
  if (attachment.info.isDirectory()) return { kind: "folder", ...(await listFolder(attachment)) };
  const kind = previewKind(attachment.path);
  if (!kind) throw new Error("The attachment is not an image, video, PDF or text file, so it cannot be previewed.");
  return withFile(attachment, async (file, size) => {
    if (isPieced(kind)) {
      if (size > PIECED_LIMIT_BYTES[kind]) throw new Error(tooLarge(size));
      return kind === "video" ? { kind, mimeType: videoMimeType(attachment.path)!, bytes: size } : { kind, bytes: size };
    }
    if (kind === "text" || kind === "html") {
      const { buffer, bytesRead } = await file.read({ buffer: Buffer.alloc(Math.min(size, MAX_PREVIEW_TEXT_BYTES)), position: 0 });
      const truncated = size > MAX_PREVIEW_TEXT_BYTES;
      const text = previewText(buffer.subarray(0, bytesRead), truncated);
      return textFormat(attachment.path) === "markdown"
        ? { kind: "markdown", markdown: text, bytes: size, truncated }
        : { kind: "text", text, bytes: size, truncated };
    }
    if (size > MAX_PREVIEW_BYTES) throw new Error(tooLarge(size));
    const { buffer, bytesRead } = await file.read({ buffer: Buffer.alloc(size), position: 0 });
    return { kind, dataUri: `data:${imageMimeType(attachment.path)};base64,${buffer.subarray(0, bytesRead).toString("base64")}`, bytes: bytesRead };
  });
}

async function listFolder(attachment: LocalAttachment): Promise<{ entries: FolderEntry[]; truncated: boolean }> {
  const { root, path, target, info } = attachment;
  const candidates = (await readdir(target, { withFileTypes: true }))
    .filter((entry) => !entry.name.startsWith(".") && safeName(entry.name) && (entry.isDirectory() || entry.isFile()))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  const current = await inspectPath(root, path);
  if (!current || !sameFile(info, current.info)) throw privateAttachment();
  const entries: FolderEntry[] = [];
  // Keep the Git output bounded, and never return raw directory entries.
  for (let i = 0; i < candidates.length; i += 128) {
    const batch = candidates.slice(i, i + 128);
    const allowed = await allowedPaths(root, batch.map((entry) => join(path, entry.name)));
    for (const entry of batch) {
      if (!allowed.has(join(path, entry.name))) continue;
      const child = await pathInfo(join(target, entry.name));
      if (!child) continue;
      if (child.isDirectory() && await pathInfo(join(target, entry.name, ".git"))) continue;
      if (!(child.isDirectory() || (child.isFile() && child.nlink === 1n))) continue;
      if (entries.length === MAX_FOLDER_ENTRIES) return { entries, truncated: true };
      entries.push({ name: entry.name, folder: child.isDirectory() });
    }
  }
  return { entries, truncated: false };
}

function tooLarge(size: number): string {
  return `The attachment is ${Math.round(size / 1024 / 1024)} MB, too large to preview.`;
}

export async function readDeliverablePiece(at: DashboardAt, id: string, offset: number): Promise<{ data: string; bytes: number }> {
  const attachment = await resolveAttachment(at, id);
  const kind = previewKind(attachment.path);
  if (!isPieced(kind)) throw new Error("The attachment isn't a video or PDF.");
  return withFile(attachment, async (file, size) => {
    if (size > PIECED_LIMIT_BYTES[kind]) throw new Error(tooLarge(size));
    const length = Math.max(0, Math.min(PIECE_BYTES, size - offset));
    if (!length) return { data: "", bytes: size };
    const { buffer, bytesRead } = await file.read({ buffer: Buffer.alloc(length), position: offset });
    return { data: buffer.subarray(0, bytesRead).toString("base64"), bytes: size };
  });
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
