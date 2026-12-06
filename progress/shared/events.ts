import { z } from "zod";
import { QUESTION_MODES } from "./question-modes.ts";
import { workspaceIdSchema } from "./workspace.ts";

// One line of `progress.jsonl`. The command-line tool writes these; the
// dashboard reducer reads them. `v` lets later versions change a shape without
// misreading old files. Which folder holds it is set up per repo.
export const PROGRESS_FILE_NAME = "progress.jsonl";
// Present once someone has opened the Progress panel for this worktree.
export const PANEL_OPENED_NAME = "progress-panel-opened";
export const EVENT_VERSION = 1;

export const TICKET_STATUSES = ["not_started", "working", "blocked", "done", "skipped"] as const;
export const ticketStatusSchema = z.enum(TICKET_STATUSES);
export type TicketStatus = z.infer<typeof ticketStatusSchema>;

const text = z.string().trim().min(1);
const minutes = z.number().int().positive().max(100_000);
// `by` is the Paseo agent that wrote the event, absent when run outside Paseo.
// An older plugin's z.object strips `ws` and reads every event as the folder's,
// so the version stays 1.
const base = { v: z.literal(EVENT_VERSION), ts: z.iso.datetime(), by: text.optional(), ws: workspaceIdSchema.optional() };

export const questionOptionSchema = z.object({
  letter: z.string().regex(/^[A-Z]$/),
  label: text,
  consequence: text.optional(),
});
export type QuestionOption = z.infer<typeof questionOptionSchema>;

const httpUrl = z.url().refine((value) => /^https?:\/\//i.test(value), "Use an HTTP or HTTPS URL");

// Something attached to a question: a local path or a web link.
export const fileLinkSchema = z
  .object({ path: text.optional(), url: httpUrl.optional(), label: text.optional() })
  .refine((file) => Boolean(file.path) !== Boolean(file.url), "Give a path or a URL");
export type FileLink = z.infer<typeof fileLinkSchema>;

export const DELIVERABLE_KINDS = ["file", "folder", "report", "screenshot", "link"] as const;

export const eventSchema = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("run.start"),
    title: text,
    subtitle: text.optional(),
    itemLabel: text.optional(),
  }),
  // Closes the run. Nothing more is recorded on it; new work needs `run.start`.
  z.object({ ...base, type: z.literal("run.finish"), outcome: text }),
  z.object({
    ...base,
    type: z.literal("ticket.add"),
    id: text,
    title: text,
    estimateMin: minutes,
    status: ticketStatusSchema.optional(),
    stage: text.optional(),
    // Another ticket in the run this one can't start until it's done.
    waitsFor: text.optional(),
    // Where the ticket is written up: a spec file or an issue link.
    source: fileLinkSchema.optional(),
  }),
  z.object({
    ...base,
    type: z.literal("ticket.update"),
    id: text,
    title: text.optional(),
    estimateMin: minutes.optional(),
    status: ticketStatusSchema.optional(),
    // The step inside the ticket, like "Build" or "Fixes". Empty clears it.
    stage: z.string().trim().optional(),
    note: z.string().trim().optional(),
    // Empty clears it.
    waitsFor: z.string().trim().optional(),
    // Empty clears it.
    source: z.union([fileLinkSchema, z.literal("")]).optional(),
    // How far the ticket's own work is, as a script or agent reports it, in
    // percent. Empty clears it. See PROGRESS_FIELDS.
    progress: z.union([z.number().min(0).max(100), z.literal("")]).optional(),
    // When the work is expected to be done. Empty clears it.
    eta: z.union([z.iso.datetime(), z.literal("")]).optional(),
    // A line about where the work is, like "Step 26000/36400". Empty clears it.
    detail: z.string().trim().optional(),
  }),
  z.object({ ...base, type: z.literal("ticket.remove"), id: text }),
  // A blocker that is not a ticket status, like a failing external service.
  z.object({ ...base, type: z.literal("stuck.set"), id: text, reason: text, ticket: text.optional() }),
  z.object({ ...base, type: z.literal("stuck.clear"), id: text }),
  // The agent asks and recommends an option. `mode` is the question mode when
  // asked; without it (0.3.0 to 1.3.x) the agent built nothing before the
  // answer, like "work-around". `big` says why the question holds even in
  // "keep-building" mode. Questions from before 0.3.0 carry `default`, the
  // option the agent carried on with unless it `waits`.
  z.object({
    ...base,
    type: z.literal("question.ask"),
    id: text,
    title: text,
    question: text,
    options: z.array(questionOptionSchema).max(26).optional(),
    // The agent's pick: an option letter, or a word such as "Looks right" when there are no options.
    recommend: text.optional(),
    mode: z.enum(QUESTION_MODES).optional(),
    big: text.optional(),
    default: text.optional(),
    waits: z.boolean().optional(),
    background: text.optional(),
    files: z.array(fileLinkSchema).optional(),
    raisedBy: text.optional(),
    // The ticket this question came up on.
    ticket: text.optional(),
  }),
  z.object({
    ...base,
    type: z.literal("question.answer"),
    id: text,
    // This event records CLI/tool input. Neither a legacy line nor a recorder ID identifies the speaker.
    source: z.literal("agent-recorded").catch("agent-recorded"),
    choice: text,
    // Optional wording entered by the recorder, not a verified quote.
    words: text.optional(),
    // True when the agent had to undo work built on another option.
    changedCourse: z.boolean().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("question.update"),
    id: text,
    question: text.optional(),
    background: text.optional(),
    files: z.array(fileLinkSchema).optional(),
    recommend: text.optional(),
  }),
  // Freezes the meaning of a reply reference. Not an answer or evidence of who acted.
  z.object({ ...base, type: z.literal("question.seal"), id: text }),
  z.object({ ...base, type: z.literal("question.remove"), id: text }),
  // `path` is relative to the worktree root, or absolute when outside it.
  z
    .object({
      ...base,
      type: z.literal("deliverable.add"),
      id: text,
      title: text,
      path: text.optional(),
      url: httpUrl.optional(),
      ticket: text.optional(),
      kind: z.enum(DELIVERABLE_KINDS).optional(),
    })
    .refine((event) => Boolean(event.path) !== Boolean(event.url), "A deliverable has a path or a URL"),
  z.object({ ...base, type: z.literal("deliverable.remove"), id: text }),
  z.object({ ...base, type: z.literal("activity.add"), id: text, text, ticket: text.optional() }),
  z.object({ ...base, type: z.literal("activity.update"), id: text, text }),
  z.object({ ...base, type: z.literal("activity.remove"), id: text }),
  // One line at the top saying what the agent is doing right now.
  z.object({ ...base, type: z.literal("ticker.set"), text }),
  z.object({ ...base, type: z.literal("ticker.clear") }),
]);

export type ProgressEvent = z.infer<typeof eventSchema>;
export type ProgressEventType = ProgressEvent["type"];

// The ticket.update fields a running job reports, maybe every minute. They are
// no change to the ticket's story, so they stay out of its history, and the
// file keeps only the latest report (see `compactRepeated` in progress-file.ts).
export const PROGRESS_FIELDS = ["progress", "eta", "detail"] as const;

type TicketUpdate = Extract<ProgressEvent, { type: "ticket.update" }>;

// A ticket.update that only reports progress.
export function isProgressReport(event: ProgressEvent): event is TicketUpdate {
  if (event.type !== "ticket.update") return false;
  const fields = Object.entries(event).filter(([key, value]) => value !== undefined && !["v", "ts", "ws", "by", "type", "id"].includes(key));
  return fields.length > 0 && fields.every(([key]) => (PROGRESS_FIELDS as readonly string[]).includes(key));
}

// What a newer event of the same key makes unreadable: a ticket's progress
// report, or the ticker, which shows only its latest line. Null for the rest.
// Each workspace has its own tickets and ticker in the shared file. An agent
// replaces only its own lines, since its last line is where it last saw the
// run (see `addedByOthers` in cli.ts).
export function repeatKey(event: ProgressEvent): string | null {
  if (isProgressReport(event)) return JSON.stringify(["progress", event.ws ?? "", event.by ?? "", event.id]);
  return event.type === "ticker.set" ? JSON.stringify(["ticker", event.ws ?? "", event.by ?? ""]) : null;
}
