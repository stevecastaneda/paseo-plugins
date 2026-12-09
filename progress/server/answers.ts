// The answers the user gave from the dashboard, until the agent that asked
// records them. Paseo's own queue holds one for a working agent.
import type { PluginHandlerContext, PluginSettings, PluginTurnOutcome } from "@getpaseo/plugin/server";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { type Answer, answerMessage, answerSchema, ANSWER_STATES, type GivenAnswer, sameAnswer, type SendResult } from "../shared/answers.ts";
import type { Dashboard, Question } from "../shared/dashboard.ts";
import type { answerSettings } from "../shared/settings.ts";
import { parseWorkspaceId } from "../shared/workspace.ts";
import { type DashboardAt, panelDashboardAt } from "./paths.ts";
import { readProgress } from "./progress-file.ts";
import { stateRoot } from "./store.ts";
import { writeFileIn } from "./system.ts";

type Paseo = PluginHandlerContext["paseo"];

// A new name: the queue before Paseo 0.18.2 kept `queued` answers the agent never got.
const FILE_NAME = "given-answers.json";

const savedSchema = z.strictObject({
  root: z.string(),
  workspaceId: z.string(),
  questionId: z.string(),
  askedAt: z.string(),
  answer: answerSchema,
  state: z.enum(ANSWER_STATES),
  agentId: z.string(),
});
type Entry = z.infer<typeof savedSchema>;

export type AnswerTarget = { workspaceId: string; workspaceDirectory: string; questionId: string; askedAt: string };

export class GivenAnswers {
  private entries: Entry[] = [];
  // One thing at a time, so an answer is never sent twice.
  private work: Promise<unknown>;
  private readonly whenWorking: () => Promise<"queue" | "now">;
  private readonly home: string;

  constructor(whenWorking: () => Promise<"queue" | "now">, home = homedir()) {
    this.whenWorking = whenWorking;
    this.home = home;
    this.work = this.load();
  }

  send(paseo: Paseo, target: AnswerTarget, answer: Answer): Promise<SendResult> {
    return this.run(async () => {
      const at = panelDashboardAt(target);
      const question = await openQuestion(at, target);
      if (!question) return "closed";
      const message = question.agentId ? answerMessage(question, answer) : null;
      if (!question.agentId || !message) return "gone";
      const before = this.find(at, target);
      if (before && sameAnswer(before.answer, answer)) return before.state;
      try {
        const agent = paseo.agents.ref(question.agentId);
        const found = await agent.refresh();
        // Paseo would bring an archived agent back. The progress file names the
        // agent, and another workspace's agent has no business with this answer.
        if (!found || agent.archivedAt || agent.workspaceId !== target.workspaceId) return "gone";
        // A steer would drop the permission request the agent is waiting on.
        const waitsForYou = Boolean(agent.pendingPermissions?.length);
        const queue = waitsForYou || (await this.whenWorking()) === "queue";
        const working = waitsForYou || agent.status === "running" || agent.status === "initializing";
        // Paseo's queue holds the answer until the turn ends, and past a Stop until the next prompt.
        // A steer joins the turn where the provider can, and interrupts it otherwise.
        await agent.send(message, { activeTurnBehavior: queue ? "queue" : "steer" });
        const entry: Entry = { root: at.root, ...pick(target), answer, state: queue && working ? "queued" : "sent", agentId: question.agentId };
        this.entries = [...this.entries.filter((other) => other !== before), entry];
        await this.save();
        return entry.state;
      } catch {
        return "failed";
      }
    });
  }

  // Paseo hands the agent what waited once a turn ends on its own. A stopped
  // turn keeps it waiting for the next prompt.
  turnEnded(agentId: string, outcome: PluginTurnOutcome["kind"]): Promise<void> {
    if (outcome === "canceled") return Promise.resolve();
    return this.change((entry) => (entry.agentId === agentId && entry.state === "queued" ? { ...entry, state: "sent" } : entry));
  }

  // What waited for an archived agent may never reach it, so its question can be answered again.
  agentGone(agentId: string): Promise<void> {
    return this.change((entry) => (entry.agentId === agentId && entry.state === "queued" ? null : entry));
  }

  given(at: DashboardAt, question: Question): GivenAnswer | undefined {
    const entry = this.find(at, { questionId: question.id, askedAt: question.askedAt });
    return entry && { answer: entry.answer, state: entry.state };
  }

  private change(update: (entry: Entry) => Entry | null): Promise<void> {
    return this.run(async () => {
      const next = this.entries.map(update);
      if (next.every((entry, index) => entry === this.entries[index])) return;
      this.entries = next.filter((entry): entry is Entry => entry !== null);
      await this.save();
    });
  }

  private run<T>(work: () => Promise<T>): Promise<T> {
    const result = this.work.then(work);
    this.work = result.catch(() => {});
    return result;
  }

  private find(at: DashboardAt, { questionId, askedAt }: Pick<AnswerTarget, "questionId" | "askedAt">): Entry | undefined {
    return this.entries.find(
      (entry) => entry.root === at.root && parseWorkspaceId(entry.workspaceId) === at.workspace && entry.questionId === questionId && entry.askedAt === askedAt,
    );
  }

  // The file only shows what the user gave; nothing is sent from it.
  private async load(): Promise<void> {
    try {
      this.entries = z.array(savedSchema).parse(JSON.parse(await readFile(join(stateRoot(this.home), FILE_NAME), "utf8")));
    } catch {
      this.entries = [];
    }
  }

  private async save(): Promise<void> {
    const open = await Promise.all(this.entries.map((entry) => openQuestion(entryAt(entry), entry).catch(() => undefined)));
    // An answer is done with once the agent has recorded it or a new run left its question behind.
    this.entries = this.entries.filter((_, index) => open[index]);
    // Only for this user to read. The answer still counts when it can't be saved.
    await writeFileIn(stateRoot(this.home), FILE_NAME, `${JSON.stringify(this.entries)}\n`, { atomic: true, mode: 0o600 }).catch(() => {});
  }
}

function pick({ workspaceId, questionId, askedAt }: AnswerTarget) {
  return { workspaceId, questionId, askedAt };
}

function entryAt(entry: Pick<Entry, "root" | "workspaceId">): DashboardAt {
  return { root: entry.root, workspace: parseWorkspaceId(entry.workspaceId) };
}

async function openQuestion(at: DashboardAt, { questionId, askedAt }: Pick<AnswerTarget, "questionId" | "askedAt">): Promise<Question | undefined> {
  const { dashboard } = await readProgress(at);
  return dashboard.questions.open.find((question) => question.id === questionId && question.askedAt === askedAt);
}

// The dashboard with the user's answer on each open question that has one.
export function withAnswers(dashboard: Dashboard, at: DashboardAt, answers?: GivenAnswers): { dashboard: Dashboard; key: string } {
  const given = dashboard.questions.open.map((question) => answers?.given(at, question));
  if (!given.some(Boolean)) return { dashboard, key: "" };
  const open = dashboard.questions.open.map((question, index) => (given[index] ? { ...question, given: given[index] } : question));
  return { dashboard: { ...dashboard, questions: { ...dashboard.questions, open } }, key: JSON.stringify(given) };
}

type Settings = Pick<PluginSettings<(typeof answerSettings)["schema"]>, "read">;

// Sending right away is the default, also when the settings can't be read.
export function whenWorkingFrom(settings: Settings): () => Promise<"queue" | "now"> {
  return async () => {
    const state = await settings.read().catch(() => null);
    return state?.status === "ready" ? state.values.whenWorking : "now";
  };
}
