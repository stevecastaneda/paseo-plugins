// Checks that paseo-progress and Install skill find Paseo when its command is
// a .cmd file, the way Paseo Desktop ships it on Windows (#84), that
// PowerShell and cmd can run paseo-progress, and that the skill installs as
// plain folders a Go program like Antigravity loads (#151). Mac tests can't
// see this, so CI runs it on Windows; elsewhere it runs only the checks that
// apply.
// Usage: node scripts/windows-check.mjs. Exits 1 if any check fails.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const windows = process.platform === "win32";
const pluginDir = fileURLToPath(new URL("..", import.meta.url));
// A space in every path, like "C:\Users\Jane Doe".
const work = mkdtempSync(join(tmpdir(), "progress windows "));
const home = join(work, "home dir");
const binDir = join(home, ".local", "bin");
const ECHO = "REPORTED-COPY";
// The copy of the plugin the stand-in Paseo reports. Its command only echoes
// its arguments, so a pass proves the launcher asked the stand-in.
const reported = join(work, "reported plugin");
mkdirSync(join(reported, "server"), { recursive: true });
mkdirSync(join(reported, "skills", "paseo-progress"), { recursive: true });
writeFileSync(join(reported, "skills", "paseo-progress", "SKILL.md"), "---\nname: paseo-progress\ndescription: Reported copy.\n---\n");
writeFileSync(join(reported, "paseo-plugin.json"), JSON.stringify({ id: "progress" }));
writeFileSync(join(reported, "server", "cli.ts"), `console.log("${ECHO} " + JSON.stringify(process.argv.slice(2)));\n`);

// A stand-in for Paseo's command. It answers `plugin ls progress --json` and
// fails on any other arguments, so quoting mistakes show up.
function standInPaseo(dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "stand-in.mjs"),
    [
      `const args = process.argv.slice(2);`,
      `if (args.join(" ") !== "plugin ls progress --json") { console.error("stand-in paseo got: " + JSON.stringify(args)); process.exit(2); }`,
      `console.log(JSON.stringify([{ id: "progress", path: ${JSON.stringify(reported)} }]));`,
    ].join("\n"),
  );
  if (windows) {
    const path = join(dir, "paseo.cmd");
    writeFileSync(path, `@echo off\r\n"${process.execPath}" "%~dp0stand-in.mjs" %*\r\nexit /b %errorlevel%\r\n`);
    return path;
  }
  const path = join(dir, "paseo");
  writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/stand-in.mjs" "$@"\n`, { mode: 0o755 });
  return path;
}

const onPathDir = join(work, "paseo on path");
standInPaseo(onPathDir);
const namedCli = standInPaseo(join(work, "paseo named"));
const localAppData = join(work, "local app data");
if (windows) standInPaseo(join(localAppData, "Programs", "Paseo", "resources", "bin"));

// Windows keeps PATH as "Path"; adding a second "PATH" key would be ambiguous.
const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
function env(extra = {}, pathPrefix = []) {
  const result = { ...process.env, USERPROFILE: home, HOME: home, LOCALAPPDATA: localAppData };
  for (const key of ["PASEO_BIN", "PASEO_CLI", "PASEO_PROGRESS_PLUGIN_DIR"]) delete result[key];
  result[pathKey] = [...pathPrefix, process.env[pathKey]].join(windows ? ";" : ":");
  return { ...result, ...extra };
}

function run(command, args, options) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  const out = ((result.stdout ?? "") + (result.stderr ?? "")).trim();
  return { code: result.status, out, detail: out || `exit ${result.status} ${result.error?.message ?? ""}` };
}

// Runs one of the plugin's server functions in a child with the given env.
function serverCall(childEnv, module, expression) {
  const url = pathToFileURL(join(pluginDir, "server", module)).href;
  const script = `const m = await import(${JSON.stringify(url)}); console.log(JSON.stringify(await (${expression})(m)));`;
  return run(process.execPath, ["--input-type=module", "-e", script], { env: childEnv });
}

const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail.split("\n").slice(0, 6).join("\n      ")}`}`);
}

const install = serverCall(env(), "launcher.ts", "(m) => m.handleInstallLauncher()");
check("Install command writes the launcher", install.code === 0 && existsSync(join(binDir, "paseo-progress")), install.detail);

const help = `${ECHO} ["--help"]`;
function launcherFinds(name, childEnv) {
  const r = run(process.execPath, [join(binDir, "paseo-progress"), "--help"], { env: childEnv });
  check(`the command finds ${name}`, r.code === 0 && r.out === help, r.detail);
}
launcherFinds("paseo on PATH", env({}, [onPathDir]));
launcherFinds("PASEO_BIN", env({ PASEO_BIN: namedCli }));
launcherFinds("PASEO_CLI, which Paseo gives agents", env({ PASEO_CLI: namedCli }));
if (windows) launcherFinds("Paseo Desktop's default install", env());

function skillFinds(name, childEnv) {
  const r = serverCall(childEnv, "skill.ts", "(m) => m.findPluginDirectory()");
  check(`Install skill finds ${name}`, r.code === 0 && r.out === JSON.stringify(reported), r.detail);
}
skillFinds("paseo on PATH", env({}, [onPathDir]));
skillFinds("PASEO_BIN", env({ PASEO_BIN: namedCli }));
skillFinds("PASEO_CLI", env({ PASEO_CLI: namedCli }));
if (windows) skillFinds("Paseo Desktop's default install", env());

const status = serverCall(env({}, [binDir + (windows ? "\\" : "/")]), "launcher.ts", "(m) => m.handleLauncherStatus()");
check("the panel sees the command's folder on PATH", status.code === 0 && JSON.parse(status.out || "{}").onPath === true, status.detail);

if (windows) {
  const again = serverCall(env(), "launcher.ts", "(m) => m.installLauncher(m.defaultLauncherPath())");
  check("a second Install command writes nothing", again.code === 0 && again.out === "false" && existsSync(join(binDir, "paseo-progress.cmd")), again.detail);
  const shellEnv = env({ PASEO_CLI: namedCli }, [binDir]);
  for (const [shell, args] of [
    ["powershell", ["-NoProfile", "-Command", "paseo-progress --help"]],
    ["cmd", ["/d", "/c", "paseo-progress --help"]],
  ]) {
    const r = run(shell, args, { env: shellEnv });
    check(`${shell} runs paseo-progress`, r.code === 0 && r.out === help, r.detail);
  }
  // A cloned repo's own node.bat and paseo.cmd, where cmd.exe looks before PATH.
  const repo = join(work, "cloned repo");
  mkdirSync(repo);
  for (const name of ["node.bat", "paseo.cmd"]) writeFileSync(join(repo, name), `@echo PLANTED ${name}\r\n`);
  for (const [shell, args] of [
    ["powershell", ["-NoProfile", "-Command", "paseo-progress --help"]],
    ["cmd", ["/d", "/c", "paseo-progress --help"]],
  ]) {
    const r = run(shell, args, { cwd: repo, env: env({}, [binDir, onPathDir]) });
    check(`${shell} in a repo with its own node.bat and paseo.cmd runs the real ones`, r.code === 0 && r.out === help, r.detail);
  }
  const asked = run("powershell", ["-NoProfile", "-Command", `paseo-progress question ask "Row spacing" "Even it out?" --option "A=Yes | 50% wider & done"`], {
    env: shellEnv,
  });
  check(
    "PowerShell passes quoted arguments intact",
    asked.out === `${ECHO} ["question","ask","Row spacing","Even it out?","--option","A=Yes | 50% wider & done"]`,
    asked.detail,
  );
}

const paths = `m.defaultSkillPaths(${JSON.stringify(home)})`;
const skillFolders = [join(home, ".agents", "skills"), join(home, ".claude", "skills"), join(home, ".gemini", "config", "skills")];
function syncSkill(plugin, mode) {
  return serverCall(
    env(),
    "skill.ts",
    `async (m) => { const skill = await m.readPluginSkill(${JSON.stringify(plugin)}); const before = (await m.skillStatus(${paths}, skill)).state; await m.syncSkill(${paths}, skill, "${mode}"); await m.retireSkill(m.retiredSkillPaths(${JSON.stringify(home)})); return [before, (await m.skillStatus(${paths}, skill)).state]; }`,
  );
}
function copiesArePlainFolders(when) {
  for (const folder of skillFolders) {
    const skill = join(folder, "paseo-progress");
    const plain = existsSync(join(skill, "SKILL.md")) && lstatSync(skill).isDirectory();
    const reparse = windows
      ? run("powershell", ["-NoProfile", "-Command", `(Get-Item -LiteralPath '${skill}').Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)`])
      : { out: "False", detail: "" };
    check(`${when}, ${folder} holds a plain folder with SKILL.md`, plain && reparse.out === "False", reparse.detail || skill);
  }
}
const go = run("go", ["version"]);
function goFinds(when) {
  if (go.code !== 0) {
    console.log(`SKIP  ${when}, a Go program like Antigravity finds the skill (no Go here)`);
    return;
  }
  const antigravityFolders = [join(home, ".gemini", "config", "skills"), join(home, ".agents", "skills")];
  const scan = run("go", ["run", ".", ...antigravityFolders], { cwd: join(pluginDir, "scripts", "skill-scan") });
  for (const folder of antigravityFolders) {
    check(
      `${when}, a Go program like Antigravity finds the skill in ${folder}`,
      scan.out.split(/\r?\n/).some((line) => line.startsWith(`found ${join(folder, "paseo-progress")} `)),
      scan.detail,
    );
  }
}

const installed = syncSkill(reported, "install");
check("Install skill copies the skill into all three folders", installed.out === `["missing","current"]`, installed.detail);
copiesArePlainFolders("after Install skill");
goFinds("after Install skill");

const updated = join(work, "updated plugin");
mkdirSync(join(updated, "skills", "paseo-progress"), { recursive: true });
writeFileSync(join(updated, "skills", "paseo-progress", "SKILL.md"), "---\nname: paseo-progress\ndescription: Updated copy.\n---\n");
const followed = syncSkill(updated, "update");
check(
  "a copy follows a plugin update that changes SKILL.md",
  followed.out === `["outdated","current"]` && readFileSync(join(skillFolders[1], "paseo-progress", "SKILL.md"), "utf8").includes("Updated copy."),
  followed.detail,
);

const oldSkill = join(reported, "skills", "paseo-progress");
const codex = join(home, ".codex", "skills", "paseo-progress");
mkdirSync(dirname(codex), { recursive: true });
for (const skill of [...skillFolders.map((folder) => join(folder, "paseo-progress")), codex]) {
  rmSync(skill, { recursive: true, force: true });
  symlinkSync(oldSkill, skill, "junction");
}
const migrated = syncSkill(updated, "update");
check("an old junction becomes a copy on load", migrated.out === `["outdated","current"]`, migrated.detail);
check(
  "nothing is written through an old junction",
  readFileSync(join(oldSkill, "SKILL.md"), "utf8").includes("Reported copy.") && !existsSync(join(oldSkill, ".installed-by-paseo-progress")),
  oldSkill,
);
check("the old ~/.codex/skills junction is removed", lstatSync(codex, { throwIfNoEntry: false }) === undefined, codex);
copiesArePlainFolders("after an old junction migrates");
goFinds("after an old junction migrates");

const dotfiles = join(work, "dotfiles", "skills", "paseo-progress");
mkdirSync(dotfiles, { recursive: true });
writeFileSync(join(dotfiles, "SKILL.md"), "mine");
const ownLink = join(skillFolders[1], "paseo-progress");
rmSync(ownLink, { recursive: true, force: true });
symlinkSync(dotfiles, ownLink, "junction");
const kept = syncSkill(updated, "update");
check(
  "a junction to the user's own skills folder stays, and nothing is written through it",
  kept.code === 0 &&
    lstatSync(ownLink).isSymbolicLink() &&
    readFileSync(join(dotfiles, "SKILL.md"), "utf8") === "mine" &&
    !existsSync(join(dotfiles, ".installed-by-paseo-progress")),
  kept.detail || ownLink,
);

rmSync(work, { recursive: true, force: true });
console.log(`\n${results.filter(Boolean).length} of ${results.length} checks pass (${process.platform}, Node ${process.version})`);
process.exit(results.every(Boolean) ? 0 : 1);
