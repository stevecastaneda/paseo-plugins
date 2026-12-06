// Where a worktree's progress files live, and the run history a repo can opt
// in to saving. The working files never touch the repo: they live outside it,
// one folder per worktree, so git never sees them and nothing needs hiding.
// Only runs the user asks to save are written into the repo, one file per run.
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { SavedRun } from "./progress-file.ts";
import { hasGitEntry, inGitFolder } from "./paths.ts";
import { createFolderIn, runProgram, writeFileIn } from "./system.ts";

const SAVE_RUNS_KEY = "paseo-progress.saveRuns";

// Git runs in the worktree through -C, never from it: a cloned repo can commit a git.exe.
export async function git(root: string, args: string[]): Promise<{ code: number; stdout: string }> {
  try {
    const { stdout } = await runProgram("git", ["-C", resolve(root), ...args]);
    return { code: 0, stdout };
  } catch (error) {
    const failed = error as { code?: number | string; stdout?: string };
    return { code: typeof failed.code === "number" ? failed.code : -1, stdout: failed.stdout ?? "" };
  }
}

// The plugin's per-user folder on this computer.
export function stateRoot(home = homedir()): string {
  return join(home, ".local", "state", "paseo-progress");
}

// The repo's saved-history folder, kept in its local git config, which every
// worktree of the repo shares and nothing commits. Polls cost one stat; git
// runs again only when the config file changes. A worktree with no .git
// entry is no repo; when git fails in one that has it, the next poll asks again.
const configFiles = new Map<string, string>();
const savedFolders = new Map<string, { mtimeMs: number; folder: string | null }>();

async function configFile(root: string): Promise<string | null> {
  if (!hasGitEntry(root)) return null;
  if (!configFiles.has(root)) {
    const { code, stdout } = await git(root, ["rev-parse", "--git-common-dir"]);
    if (code !== 0 || !stdout.endsWith("\n")) return null;
    configFiles.set(root, join(resolve(root, stdout.slice(0, -1)), "config"));
  }
  return configFiles.get(root)!;
}

// Whether git answers for the worktree's repo, which saving run history needs.
export async function inGitRepo(root: string): Promise<boolean> {
  return (await configFile(root)) !== null;
}

// The folder runs are saved to, relative to the worktree root, or null. A
// folder set outside Paseo gets the same check as one picked in it.
export async function historyFolder(root: string): Promise<string | null> {
  const file = await configFile(root);
  if (file === null) return null;
  const mtimeMs = (await stat(file).catch(() => null))?.mtimeMs ?? 0;
  const cached = savedFolders.get(file);
  if (cached && cached.mtimeMs === mtimeMs) return cached.folder;
  const folder = await readHistoryFolder(root);
  savedFolders.set(file, { mtimeMs, folder });
  return folder;
}

async function readHistoryFolder(root: string): Promise<string | null> {
  if (!hasGitEntry(root)) return null;
  const { code, stdout } = await git(root, ["config", "--local", "--no-includes", "--null", "--get", SAVE_RUNS_KEY]);
  if (code !== 0 || !stdout.endsWith("\0")) return null;
  // Strip Git's delimiter, not whitespace from the actual directory name.
  const checked = checkFolder(stdout.slice(0, -1));
  return "folder" in checked ? checked.folder : null;
}

// Picker paths use / on every host. Accept old native Windows separators, but
// never normalize a component into a different directory or across a link.
export function checkFolder(raw: string): { folder: string } | { error: string } {
  if (!raw.trim()) return { error: "Choose a folder" };
  const folder = (process.platform === "win32" ? raw.replaceAll("\\", "/") : raw).replace(/\/+$/, "");
  const parts = folder.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.includes("\\") || part.includes("\0"))) {
    return { error: "Choose a folder inside the repo" };
  }
  if (inGitFolder(folder)) return { error: "Choose a folder outside .git" };
  if (process.platform === "win32" && parts.some((part) => /[<>:"|?*]|[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
    return { error: "Choose a folder with an unambiguous Windows name" };
  }
  return { folder };
}

function missing(error: unknown): null {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  return null;
}

// Walk from the real root for each operation, even if the choice is cached in
// the panel. An initialized submodule or linked worktree has a .git *file*.
async function historyDirectory(root: string, folder: string, create: boolean): Promise<string | null> {
  // gitlinks are repository boundaries even before the submodule is initialized
  // and has a .git entry on disk. Use literal, top-level paths and NUL records.
  if (folder) {
    const parts = folder.split("/");
    const { code, stdout } = await git(root, ["--literal-pathspecs", "ls-files", "--cached", "-z", "--", parts[0]!]);
    if (code !== 0) return null;
    // A directory component which itself names a tracked file/symlink or
    // gitlink is not an ordinary directory, regardless of checkout state.
    const ancestors = new Set(parts.map((_, index) => parts.slice(0, index + 1).join("/")));
    if (stdout.split("\0").some((path) => ancestors.has(path))) return null;
  }
  let directory = await realpath(root);
  for (const part of folder ? folder.split("/") : []) {
    const child = join(directory, part);
    const info = await lstat(child).catch(missing);
    if (info) {
      if (!info.isDirectory() || (await lstat(join(child, ".git")).catch(missing))) return null;
      // Reject filesystem aliases (case, short names, Unicode) rather than
      // silently accepting a different spelling, especially an alias of .git.
      if (!(await readdir(directory)).includes(part)) return null;
    } else if (create) {
      await createFolderIn(directory, part);
    }
    directory = child;
  }
  return directory;
}

// Starts or stops saving runs for the whole repo. Files already saved stay.
export async function setHistoryFolder(root: string, raw: string | null): Promise<string | null> {
  const config = await configFile(root);
  if (!config) throw new Error("Could not find this repo's git settings.");
  if (raw === null) {
    const { code } = await git(root, ["config", "--local", "--unset-all", SAVE_RUNS_KEY]);
    // 5: it wasn't set, which is what was asked for.
    if (code !== 0 && code !== 5) throw new Error("Could not change this repo's git settings.");
    savedFolders.delete(config);
    return null;
  }
  const checked = checkFolder(raw);
  if ("error" in checked) throw new Error(checked.error);
  if (!(await historyDirectory(root, checked.folder, false))) throw new Error("Choose a folder inside this repo, outside linked folders and nested repos.");
  const { code } = await git(root, ["config", "--local", SAVE_RUNS_KEY, checked.folder]);
  if (code !== 0) throw new Error("Could not save this in the repo's git settings. Is it a git repo?");
  savedFolders.delete(config);
  return checked.folder;
}

// The preferred name: start time to the second and a readable title slug.
// Collisions (including two starts in the same second) are handled at export.
export function runFileName(startedAt: string, title: string): string {
  const stamp = startedAt
    .replace(/\.\d+Z$/, "")
    .replace(/[-:]/g, "")
    .replace("T", "-");
  if (!/^\d{8}-\d{4}(?:\d{2})?Z?$/.test(stamp)) throw new Error("Invalid run start time for history export.");
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${stamp}${slug ? `-${slug}` : ""}.jsonl`;
}

// After each change: when the repo saves runs, rewrite the current run's file
// with every event from its start. Runs before the first start aren't saved.
export async function saveRunCopy(root: string, run: SavedRun | null): Promise<void> {
  if (!run) return;
  const folder = await readHistoryFolder(root);
  if (!folder) return;
  const directory = await historyDirectory(root, folder, true);
  if (!directory) return;

  // A name alone doesn't establish ownership. Keep the last published file's
  // identity in private worktree state (under the same lock as the run). This
  // survives separate CLI calls and never requires reading a repo file.
  const key = createHash("sha256").update(JSON.stringify([folder, run.workspace, run.startLine, run.startedAt, run.title])).digest("hex");
  const receiptPath = join("history-exports", key);
  const receipt = await readFile(join(run.store, receiptPath), "utf8").catch(missing);
  const preferred = runFileName(run.startedAt, run.title);
  const alternative = preferred.replace(/\.jsonl$/, `-${key.slice(0, 12)}.jsonl`);
  const names = receipt?.startsWith(`${alternative}\n`) ? [alternative, preferred] : [preferred, alternative];
  const text = `${run.lines.join("\n")}\n`;
  for (const name of names) {
    const path = join(directory, name);
    const info = await lstat(path, { bigint: true }).catch(missing);
    if (info) {
      if (!info.isFile() || info.nlink !== 1n || receipt !== exportReceipt(name, info)) continue;
      // Replace our own last copy; never truncate an inode in place.
      await writeFileIn(directory, name, text, { atomic: true });
    } else {
      try {
        await writeFileIn(directory, name, text, { exclusive: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw error;
      }
    }
    await writeFileIn(run.store, receiptPath, exportReceipt(name, await lstat(path, { bigint: true })), { atomic: true });
    return;
  }
  // Both names are occupied by something else. Keep the private run intact.
}

function exportReceipt(name: string, file: { dev: bigint; ino: bigint; size: bigint; ctimeNs: bigint; mtimeNs: bigint }): string {
  return `${name}\n${file.dev}:${file.ino}:${file.size}:${file.ctimeNs}:${file.mtimeNs}`;
}

// The folders directly inside one folder of the worktree ("" is the top), for
// the folder picker. .git folders are left out; so are links, which could leave the repo.
export async function listFolders(root: string, folder: string): Promise<{ folder: string; folders: string[] }> {
  const checked = folder === "" ? { folder: "" } : checkFolder(folder);
  if ("error" in checked) throw new Error(checked.error);
  const directory = await historyDirectory(root, checked.folder, false);
  if (!directory) throw new Error("Choose a folder inside this repo, outside linked folders and nested repos.");
  const entries = await readdir(directory, { withFileTypes: true }).catch((error) => missing(error) ?? []);
  const folders: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || "error" in checkFolder(entry.name) || (await lstat(join(directory, entry.name, ".git")).catch(missing))) continue;
    folders.push(entry.name);
  }
  return { folder: checked.folder, folders: folders.toSorted((a, b) => a.localeCompare(b)) };
}
