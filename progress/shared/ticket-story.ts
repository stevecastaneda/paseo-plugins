import type { Activity, Deliverable, Question, Ticket } from "./dashboard.ts";
import type { TicketStatus } from "./events.ts";

export type TimelineLabel =
  | { kind: "added" }
  | { kind: "reset" }
  | { kind: "stage"; stage: string }
  | { kind: "status"; status: TicketStatus }
  | { kind: "waiting"; id: string };

// One span in a ticket's life: from a status or stage change to the next one.
export interface TimelineStep {
  at: string;
  // When the next step began; null while this one is still going (or it's the end).
  until: string | null;
  label: TimelineLabel;
  status: TicketStatus;
  notes: string[];
}

// Where a related item came from: tagged with `--ticket`, or logged while the
// ticket was the one working (older entries, recorded before tags existed).
export type Link = "tagged" | "by-time";

export interface TicketStory {
  timeline: TimelineStep[];
  deliverables: Deliverable[];
  questions: Array<Question & { link: Link }>;
  activity: Array<Activity & { link: Link }>;
}

function labelFor(status: TicketStatus, stage: string | undefined, first: boolean): TimelineLabel {
  if (first && status === "not_started") return { kind: "added" };
  if (status === "working" && stage) return { kind: "stage", stage };
  return status === "not_started" ? { kind: "reset" } : { kind: "status", status };
}

export function ticketTimeline(ticket: Ticket): TimelineStep[] {
  const steps: TimelineStep[] = [];
  let status: TicketStatus = "not_started";
  let stage: string | undefined;
  ticket.history.forEach((change, index) => {
    const statusChanged = change.status !== undefined && change.status !== status;
    const stageChanged = change.stage !== undefined && (change.stage || undefined) !== stage;
    if (change.status !== undefined) status = change.status;
    if (change.stage !== undefined) stage = change.stage || undefined;
    // A new step when the status changes, or the stage changes while working.
    if (index === 0 || statusChanged || (stageChanged && status === "working")) {
      steps.push({ at: change.at, until: null, label: labelFor(status, stage, index === 0), status, notes: [] });
    }
    if (change.note) steps[steps.length - 1].notes.push(change.note);
  });
  steps.forEach((step, index) => {
    step.until = steps[index + 1]?.at ?? null;
  });
  return steps;
}

// Spans when this ticket was the one working, for matching untagged entries by time.
// Each includes its start but not its end, so an entry logged at a handoff
// belongs to the ticket that just started.
function workingWindows(steps: TimelineStep[], nowMs: number): Array<[number, number]> {
  return steps.filter((step) => step.status === "working").map((step) => [Date.parse(step.at), step.until ? Date.parse(step.until) : nowMs + 1]);
}

export function ticketStory(ticket: Ticket, related: { deliverables: Deliverable[]; questions: Question[]; activity: Activity[] }, nowMs: number): TicketStory {
  const timeline = ticketTimeline(ticket);
  const windows = workingWindows(timeline, nowMs);
  const during = (iso: string) => windows.some(([from, to]) => Date.parse(iso) >= from && Date.parse(iso) < to);
  const link = <T extends { ticketId?: string }>(item: T, at: string): Link | null =>
    item.ticketId ? (item.ticketId === ticket.id ? "tagged" : null) : during(at) ? "by-time" : null;
  return {
    timeline,
    deliverables: related.deliverables.filter((deliverable) => deliverable.ticketId === ticket.id),
    questions: related.questions.flatMap((question) => {
      const found = link(question, question.askedAt);
      return found ? [{ ...question, link: found }] : [];
    }),
    activity: related.activity.flatMap((entry) => {
      const found = link(entry, entry.at);
      return found ? [{ ...entry, link: found }] : [];
    }),
  };
}
