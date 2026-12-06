// Answers on their way from the dashboard to the agent that asked. Answers for a
// working agent wait here until its turn ends.
// COMPAT(humanQueue): Paseo 0.17 queues messages between agents only, and the
// app's own queue isn't open to plugins. Once Paseo takes `queue` from plugins,
// deliver() can hand it the message and this queue can go.
import type { PluginHandlerContext, PluginSettings, PluginTurnOutcome } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { type Answer, answerMessage, answerSchema, type AnswerState, ANSWER_STATES, type GivenAnswer, sameAnswer, type SendResult } from "../shared/answers.ts";
import type { Dashboard, Question } from "../shared/dashboard.ts";
import type { answerSettings } from "../shared/settings.ts";
import { parseWorkspaceId } from "../shared/workspace.ts";
import { type DashboardAt, panelDashboardAt } from "./paths.ts";
import { questionBinding, readProgress, sealQuestion } from "./progress-file.ts";
import { stateRoot } from "./store.ts";
import { writeFileIn } from "./system.ts";

type Paseo = PluginHandlerContext["paseo"];
type AgentHandle = ReturnType<Paseo["agents"]["ref"]>;

type Trigger = "press" | "press-now" | "turn-ended" | "turn-canceled";

const FILE_NAME = "answers.json";
// Catches a turn that ended while the plugin wasn't listening.
export const RETRY_MS = 10_000;

const savedSchema = z.strictObject({
  root: z.string(),
  workspaceId: z.string(),
  questionId: z.string(),
  askedAt: z.string(),
  binding: z.string().min(1),
  version: z.string().min(1),
  answer: answerSchema,
  state: z.enum(ANSWER_STATES),
});
type Saved = z.infer<typeof savedSchema>;
type Entry = Saved & { agentId?: string };
type Reference = Pick<Entry, "questionId" | "askedAt" | "binding">;
export type AnswerTarget = Reference & { workspaceId: string; workspaceDirectory: string; expected: string | null };

export function prepareCopy(target: Omit<AnswerTarget, "expected">) {
  return sealQuestion(panelDashboardAt(target), target);
}

// Includes state: a discard shown before delivery cannot take back a sent answer.
function version(entry?: Entry): string | null {
  return entry ? `${entry.version}:${entry.state}` : null;
}

export class AnswerQueue {
  private entries: Entry[] = [];
  private paseo: Paseo | null = null;
  // One thing at a time, including version checks from different clients.
  private work: Promise<unknown>;
  private readonly whenWorking: () => Promise<"queue" | "now">;
  private readonly home: string;

  constructor(whenWorking: () => Promise<"queue" | "now">, home = homedir()) {
    this.whenWorking = whenWorking;
    this.home = home;
    this.work = this.load();
  }

  // Paseo hands its API to handlers and hooks only; the retry borrows the last one.
  capture(paseo: Paseo): void {
    this.paseo = paseo;
  }

  // `now` skips the wait for the turn to end, not the question or pending-answer checks.
  send(target: AnswerTarget, answer: Answer, now = false): Promise<SendResult> {
    return this.run(async () => {
      const at = panelDashboardAt(target);
      const question = await openQuestion(at, target);
      if (!question) return "closed";
      if (target.binding !== questionBinding(question)) return "stale";
      if (!question.agentId || !answerMessage(question, answer)) return "gone";
      const before = this.find(at, target);
      if (version(before) !== target.expected) return "stale";
      if (before?.state === "sent" && sameAnswer(before.answer, answer)) return "sent";
      const sealed = await sealQuestion(at, target);
      if (sealed !== "ready") return sealed;
      const entry: Entry = {
        root: at.root,
        workspaceId: target.workspaceId,
        questionId: question.id,
        askedAt: question.askedAt,
        binding: target.binding,
        version: randomUUID(),
        answer,
        state: "queued",
        agentId: question.agentId,
      };
      this.entries = [...this.entries.filter((other) => other !== before), entry];
      const result = await this.deliver([entry], now || (await this.whenWorking()) === "now" ? "press-now" : "press");
      await this.save();
      return result;
    });
  }

  cancel(target: AnswerTarget): Promise<boolean> {
    return this.run(async () => {
      const at = panelDashboardAt(target);
      const entry = this.find(at, target);
      if (!entry || entry.state === "sent" || target.expected !== version(entry) || !(await boundQuestion(entry))) return false;
      this.drop(entry);
      await this.save();
      return true;
    });
  }

  turnEnded(agentId: string, outcome: PluginTurnOutcome["kind"]): Promise<void> {
    return this.run(async () => {
      const waiting = this.waitingFor(agentId);
      if (!waiting.length) return;
      await this.deliver(waiting, outcome === "canceled" ? "turn-canceled" : "turn-ended");
      await this.save();
    });
  }

  agentGone(agentId: string): Promise<void> {
    return this.run(async () => {
      const waiting = this.waitingFor(agentId);
      for (const entry of waiting) entry.state = "held";
      if (waiting.length) await this.save();
    });
  }

  retry(): Promise<void> {
    if (!this.paseo || !this.entries.some((entry) => entry.state === "queued")) return Promise.resolve();
    return this.run(async () => {
      const agents = new Set(this.entries.flatMap((entry) => (entry.state === "queued" && entry.agentId ? [entry.agentId] : [])));
      for (const agentId of agents) await this.deliver(this.waitingFor(agentId), "turn-ended");
      await this.save();
    });
  }

  given(at: DashboardAt, question: Question, binding: string): GivenAnswer | undefined {
    const entry = question.sealed && this.find(at, { questionId: question.id, askedAt: question.askedAt, binding });
    return entry ? { answer: entry.answer, state: entry.state, version: version(entry)! } : undefined;
  }

  private run<T>(work: () => Promise<T>): Promise<T> {
    const result = this.work.then(work);
    this.work = result.catch(() => {});
    return result;
  }

  private find(at: DashboardAt, target: Reference): Entry | undefined {
    return this.entries.find(
      (entry) => entry.root === at.root && parseWorkspaceId(entry.workspaceId) === at.workspace &&
        entry.questionId === target.questionId && entry.askedAt === target.askedAt && entry.binding === target.binding,
    );
  }

  private waitingFor(agentId: string): Entry[] {
    return this.entries.filter((entry) => entry.state === "queued" && entry.agentId === agentId);
  }

  private drop(entry: Entry): void {
    this.entries = this.entries.filter((other) => other !== entry);
  }

  // Sends one agent's answers as one message, or leaves them queued while it works.
  private async deliver(entries: Entry[], trigger: Trigger): Promise<SendResult> {
    if (!this.paseo) return "queued";
    const set = (state: AnswerState) => {
      for (const entry of entries) entry.state = state;
      return state;
    };
    try {
      const agent = this.paseo.agents.ref(entries[0].agentId!);
      const found = await agent.refresh();
      // Paseo would bring an archived agent back. Another workspace's agent
      // has no business with this answer.
      if (!found || agent.archivedAt || entries.some((entry) => entry.workspaceId !== agent.workspaceId)) {
        for (const entry of entries) this.drop(entry);
        return "gone";
      }
      // Recheck after refresh: the question may have been withdrawn or recorded meanwhile.
      const messages: string[] = [];
      for (const entry of entries) {
        const question = await boundQuestion(entry);
        const message = question && question.agentId === entry.agentId && answerMessage(question, entry.answer);
        if (message) messages.push(message);
        else this.drop(entry);
      }
      if (!messages.length) return "closed";
      const next = nextStep(agent, trigger);
      if (next !== "send") return set(next);
      // Joins a running turn instead of interrupting it, where the provider can.
      await agent.send(messages.join("\n\n"), { activeTurnBehavior: "steer" });
      return set("sent");
    } catch {
      return set("held");
    }
  }

  // What was waiting when the plugin stopped is held, not sent: the file sits
  // where any program of the user's can write, so the user sees each answer first.
  private async load(): Promise<void> {
    try {
      const saved = z.array(z.unknown()).parse(JSON.parse(await readFile(join(stateRoot(this.home), FILE_NAME), "utf8")));
      for (const item of saved) {
        const entry = savedSchema.safeParse(item);
        // Never upgrade legacy entries to the current wording, or send on restart.
        if (entry.success) this.entries.push({ ...entry.data, state: entry.data.state === "queued" ? "held" : entry.data.state });
      }
    } catch {
      this.entries = [];
    }
  }

  private async save(): Promise<void> {
    const open = await Promise.all(this.entries.map((entry) => boundQuestion(entry).catch(() => undefined)));
    this.entries = this.entries.filter((_, index) => open[index]);
    const saved = this.entries.map(({ agentId, ...entry }) => entry);
    // Only for this user to read. The answer still goes out when it can't be saved.
    await writeFileIn(stateRoot(this.home), FILE_NAME, `${JSON.stringify(saved)}\n`, { atomic: true, mode: 0o600 }).catch(() => {});
  }
}

function nextStep({ status, pendingPermissions }: Pick<AgentHandle, "status" | "pendingPermissions">, trigger: Trigger): "send" | "queued" | "held" {
  // A message would drop the permission request the agent is waiting on.
  if (pendingPermissions?.length) return "queued";
  if (status === "running" || status === "initializing") return trigger === "press-now" ? "send" : "queued";
  if (trigger === "press" || trigger === "press-now") return "send";
  // Stop and a replacing message share a reason, but a replaced turn still reads as running.
  // Sending to a closed agent reopens it.
  return trigger === "turn-canceled" || status === "closed" ? "held" : "send";
}

async function openQuestion(at: DashboardAt, { questionId, askedAt }: Reference): Promise<Question | undefined> {
  const { dashboard } = await readProgress(at);
  return dashboard.questions.open.find((question) => question.id === questionId && question.askedAt === askedAt);
}

async function boundQuestion(entry: Entry): Promise<Question | undefined> {
  const question = await openQuestion({ root: entry.root, workspace: parseWorkspaceId(entry.workspaceId) }, entry);
  return question?.sealed && questionBinding(question) === entry.binding ? question : undefined;
}

export function withAnswers(dashboard: Dashboard, at: DashboardAt, queue?: AnswerQueue): { dashboard: Dashboard; key: string } {
  if (!dashboard.questions.open.length) return { dashboard, key: "" };
  const open = dashboard.questions.open.map((question) => {
    const binding = questionBinding(question);
    return { ...question, binding, given: queue?.given(at, question, binding) };
  });
  return { dashboard: { ...dashboard, questions: { ...dashboard.questions, open } }, key: JSON.stringify(open.map(q => q.given?.version)) };
}

type Settings = Pick<PluginSettings<(typeof answerSettings)["schema"]>, "read">;

export function whenWorkingFrom(settings: Settings): () => Promise<"queue" | "now"> {
  return async () => {
    const state = await settings.read().catch(() => null);
    return state?.status === "ready" ? state.values.whenWorking : "now";
  };
}
