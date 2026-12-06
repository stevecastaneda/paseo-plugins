import { messagesFor, type ProgressMessages } from "./i18n";
import type { AttentionResult } from "../shared/rpc";

// What an agent's Progress pill shows, decided in one place so its label, its
// icon and what pressing it does can't disagree.
// - "attention": questions waiting or something stuck; opens a popover.
// - "started": a run whose panel has never been opened.
// - "open": a way back into an unfinished run's panel.
export type Pill =
  | { mode: "attention"; label: string; icon: "stuck" | "questions" }
  | { mode: "started" | "open"; label: "Progress"; icon: "working" | "checklist" };

// What needs the user first, else a way into an unfinished run. Desktop and
// browsers hide the ordinary pill while the panel is visible; native phones
// keep their one-tap entry. Null when there's no pill.
export function pillFor(
  report: AttentionResult | undefined,
  workspace: { phone: boolean; running: boolean; panelVisible: boolean },
  m: ProgressMessages = messagesFor("en"),
): Pill | null {
  if (!report?.configured) return null;
  const { questions, stuck } = report;
  if (questions || stuck) {
    // Paseo cuts composer pills off at 160 px, so when something is stuck
    // too, the questions shorten to "2Q" to leave room for "1 stuck".
    const parts = [];
    if (questions) parts.push(stuck ? m.shortQuestions(questions) : m.questionCount(questions));
    if (stuck) parts.push(m.stuckCount(stuck));
    return { mode: "attention", label: parts.join(" · "), icon: stuck ? "stuck" : "questions" };
  }
  if (report.run === "closed" || (!workspace.phone && workspace.panelVisible)) return null;
  const icon = report.run === "ticketsLeft" && workspace.running ? "working" : "checklist";
  return { mode: report.panelOpened ? "open" : "started", label: "Progress", icon };
}

// A worktree with nothing going on (no file, or a closed run with nothing
// waiting), which the pill checks less often.
export function isIdle(report: AttentionResult): boolean {
  return report.run === "closed" && !report.questions && !report.stuck;
}
