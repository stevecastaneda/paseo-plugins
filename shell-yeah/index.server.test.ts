import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import contribute from "./index.server.ts";
import type { RunRegistry } from "./server/runs.ts";
import { plainText, type RunRow } from "./shared/row.ts";
import { start } from "./shared/rpc.ts";

type Append = (item: { id: string; data: RunRow }) => Promise<void>;
type Start = (input: Parameters<RunRegistry["start"]>[0], ctx: PluginHandlerContext) => ReturnType<RunRegistry["start"]>;

function api(append: Append) {
  return { agents: { ref: () => ({ timeline: { append } }) } };
}

function harness(t: TestContext, background?: Append) {
  const home = mkdtempSync(join(tmpdir(), "shell-yeah-"));
  const key = process.platform === "win32" ? "LOCALAPPDATA" : "HOME";
  const previous = process.env[key];
  process.env[key] = home;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
    rmSync(home, { recursive: true, force: true });
  });
  let handleStart!: Start;
  const shutdown = contribute({
    paseo: background && api(background),
    handle(contract: unknown, handler: Start) {
      if (contract === start) handleStart = handler;
    },
    addHook() {},
  } as unknown as PluginServerContext);
  const run = (append: Append, cwd = home) =>
    handleStart({ agentId: "agent", command: "echo done", cwd, origin: "user" }, { paseo: api(append) } as unknown as PluginHandlerContext);
  return { run, home, shutdown };
}

for (const durable of [true, false]) {
  const scenario = durable ? "after the start RPC expires" : "on older Paseo without server.paseo";
  test(`an unwatched command saves its finished card ${scenario}`, { timeout: 10_000 }, async (t) => {
    const saved = new Map<string, RunRow>();
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const update: Append = async ({ id, data }) => {
      if (!saved.has(id)) throw new Error("Only the caller can create a card");
      saved.set(id, data);
      finish();
    };
    const { run, home, shutdown } = harness(t, durable ? update : undefined);
    t.after(shutdown);
    let expired = false;
    const append: Append = async (item) => {
      if (expired) {
        finish();
        throw new Error("Caller disconnected");
      }
      if (saved.has(item.id)) return update(item);
      saved.set(item.id, item.data);
    };
    const invalid = await run(append, join(home, "missing"));
    assert.equal(saved.get(invalid.runId)?.phase.kind, "failed");
    const { runId } = await run(append);
    expired = durable;
    assert.equal(saved.get(runId)?.phase.kind, "running");
    await finished;
    const row = saved.get(runId)!;
    assert.equal(row.phase.kind, "ok");
    assert.equal(plainText(row.output.lines).trim(), "done");
  });
}

test("concurrent starts cannot borrow another caller's permission to write", async (t) => {
  const { run, shutdown } = harness(t, async () => {});
  t.after(shutdown);
  const denied = run(async () => {
    throw new Error("Write denied");
  });
  const allowed = run(async () => {});
  await Promise.all([assert.rejects(denied, /Write denied/), allowed]);
});

test("shutdown cannot create a card when the caller's first write fails", async (t) => {
  const background: string[] = [];
  const { run, shutdown } = harness(t, async ({ data }) => {
    background.push(data.phase.kind);
  });
  let stopping!: Promise<void>;
  const startRun = run(async ({ data }) => {
    if (data.phase.kind === "running") {
      await Promise.resolve();
      stopping = shutdown();
    }
    throw new Error("Write denied");
  });
  await assert.rejects(startRun, /Write denied/);
  await stopping;
  assert.deepEqual(background, []);
});
