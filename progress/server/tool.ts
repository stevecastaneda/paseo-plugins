import type { AgentToolContext, AgentToolDefinition, AgentToolResult, PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { DELIVERABLE_KINDS, ticketStatusSchema } from "../shared/events.ts";
import type { ToolsState } from "../shared/rpc.ts";
import { PROGRESS_TOOL_NAMES, type ProgressToolName } from "../shared/tools.ts";
import { parseWorkspaceId } from "../shared/workspace.ts";
import { commandSummary, runCli } from "./cli.ts";

// defineAgentTool's typing for a tool named by its key in `tools`. Paseo
// validates the input before execute.
type Tool = Omit<AgentToolDefinition, "name">;

function agentTool<Input extends z.ZodType>(
  tool: Omit<Tool, "input" | "execute"> & {
    input: Input;
    execute(input: z.output<Input>, context: AgentToolContext): Promise<AgentToolResult>;
  },
): Tool {
  return { ...tool, execute: (input, context) => tool.execute(input as z.output<Input>, context) };
}

async function run(args: string[], { agent }: AgentToolContext): Promise<AgentToolResult> {
  const lines: string[] = [];
  const code = await runCli(args, { cwd: agent.cwd, agentId: agent.id, workspace: parseWorkspaceId(agent.workspaceId), out: (line) => lines.push(line) });
  return { text: lines.join("\n"), isError: code !== 0 };
}

type Flags = Record<string, string | number | string[] | undefined>;

// Flags go as --name=value so a value starting with "-" stays a value, and the
// positionals follow "--" so a title starting with "-" isn't read as a flag.
function commandArgs(command: string, positionals: string[], flags: Flags = {}): string[] {
  const options = Object.entries(flags).flatMap(([name, value]) => (value === undefined ? [] : [value].flat().map((entry) => `--${name}=${entry}`)));
  return [...command.split(" "), ...options, "--", ...positionals];
}

// The command's --help summary, with its flags renamed to this tool's fields.
const FIELD_FOR_FLAG: Record<string, string> = { estimate: "estimateMinutes", option: "options", file: "files" };
function toolSummary(command: string): string {
  return commandSummary(command).replace(
    /--([a-z]+(?:-[a-z]+)*)/g,
    (_, flag: string) => FIELD_FOR_FLAG[flag] ?? flag.replace(/-([a-z])/g, (_m, letter: string) => letter.toUpperCase()),
  );
}

function commandTool<Input extends z.ZodType>(title: string, command: string, input: Input, args: (input: z.output<Input>) => string[]) {
  return agentTool({
    title: `Progress: ${title}`,
    description: `Progress dashboard for this worktree in Paseo. ${toolSummary(command)}`,
    input,
    execute: (value, context) => run(args(value), context),
  });
}

// Claude Code hides a tool's inputs until the agent loads it, so an agent
// that skipped loading the answer tool guesses its field names.
export const ANSWER_NOTE =
  "When the user replies, record it with progress_question_answer: id is this question's reference, choice is the option letter or their own short answer, and words is what they said.";

function withNote(tool: Tool, note: string): Tool {
  return {
    ...tool,
    async execute(input, context) {
      const result = await tool.execute(input, context);
      return result.isError ? result : { ...result, text: `${result.text}\n${note}` };
    },
  };
}

const ticketId = (what: string) => z.string().describe(`${what}, like T03`);
const estimate = z.number().int().describe("Whole minutes, like 90");
const ticketSource = z.string().describe("Spec file path or http(s) link where the ticket is written up");

// Keyed by name, so the compiler holds this to the shared list.
const tools: Record<ProgressToolName, Tool> = {
  progress_show: commandTool("Show", "show", z.object({}), () => ["show"]),
  progress_start: commandTool(
    "Start run",
    "start",
    z.object({
      title: z.string(),
      subtitle: z.string().optional(),
      itemLabel: z.string().optional().describe('What to call each item instead of "Ticket", like Step'),
    }),
    ({ title, subtitle, itemLabel }) => commandArgs("start", [title], { subtitle, "item-label": itemLabel }),
  ),
  progress_ticket_add: commandTool(
    "Add ticket",
    "ticket add",
    z.object({
      title: z.string().describe('Like "Ticket 01: Export button"'),
      estimateMinutes: estimate,
      status: ticketStatusSchema.optional(),
      stage: z.string().optional().describe("The step in progress when it starts as working, like Build"),
      waitsFor: ticketId("A ticket this one can't start before").optional(),
      source: ticketSource.optional(),
    }),
    ({ title, estimateMinutes, status, stage, waitsFor, source }) =>
      commandArgs("ticket add", [title], { estimate: estimateMinutes, status, stage, "waits-for": waitsFor, source }),
  ),
  progress_ticket_update: commandTool(
    "Update ticket",
    "ticket update",
    z.object({
      id: ticketId("The ticket"),
      status: ticketStatusSchema.optional(),
      stage: z.string().optional().describe('The step in progress, like Build or Fixes; "" clears it'),
      title: z.string().optional(),
      estimateMinutes: estimate.optional(),
      note: z.string().optional(),
      waitsFor: z.string().optional().describe('A ticket this one can\'t start before, like T02; "" clears it'),
      source: z.string().optional().describe('Spec file path or http(s) link where the ticket is written up; "" clears it'),
      progress: z
        .union([z.number(), z.string()])
        .optional()
        .describe(
          'Percent done, 0 to 100, like 73, or a count like "26000/36400"; "" clears it. Only for a job that measures its own progress, like a training run; never estimate one for coding work.',
        ),
      eta: z
        .string()
        .optional()
        .describe(
          'When it should be done: time left like "25m" or "1h 20m", a clock time like "16:10", or an ISO time; "" clears it. Only for a job that measures its own progress, like a training run; never estimate one for coding work.',
        ),
      detail: z
        .string()
        .optional()
        .describe(
          'One line about where it is, like "Step 26000/36400"; "" clears it. Only for a job that measures its own progress, like a training run; never estimate one for coding work.',
        ),
    }),
    ({ id, status, stage, title, estimateMinutes, note, waitsFor, source, progress, eta, detail }) =>
      commandArgs("ticket update", [id], { status, stage, title, estimate: estimateMinutes, note, "waits-for": waitsFor, source, progress, eta, detail }),
  ),
  progress_question_ask: withNote(
    commandTool(
      "Ask question",
      "question ask",
      z.object({
        title: z.string().describe("A short title"),
        question: z.string(),
        options: z.array(
          z.object({
            letter: z.string().describe("A, B, C, ..."),
            label: z.string(),
            consequence: z.string().describe("What picking it means for the user"),
          }),
        ),
        recommend: z.string().describe("The option letter you would pick"),
        big: z.string().optional().describe("Only for a big question: which test it meets, in a few plain words"),
        background: z.string().optional(),
        files: z
          .array(
            z.object({
              target: z.string().describe("A file path or http(s) link, like a screenshot"),
              label: z.string().optional(),
            }),
          )
          .optional(),
        ticket: ticketId("The ticket it's about").optional(),
      }),
      ({ title, question, options, recommend, big, background, files, ticket }) =>
        commandArgs("question ask", [title, question], {
          option: options.map(({ letter, label, consequence }) => `${letter}=${label} | ${consequence}`),
          recommend,
          big,
          background,
          file: files?.map(({ target, label }) => (label ? `${target}=${label}` : target)),
          ticket,
        }),
    ),
    ANSWER_NOTE,
  ),
  progress_question_answer: commandTool(
    "Record answer",
    "question answer",
    z.object({
      id: z.string().describe("The question, like Q2"),
      choice: z.string().describe("An option letter, or the user's own short answer"),
      words: z.string().optional().describe("What the user said"),
    }),
    ({ id, choice, words }) => commandArgs("question answer", [id, choice], { words }),
  ),
  progress_deliverable_add: commandTool(
    "Add deliverable",
    "deliverable add",
    z.object({
      title: z.string(),
      target: z.string().describe("A file or folder path, or an http(s) link"),
      ticket: ticketId("The ticket it belongs to").optional(),
      kind: z.enum(DELIVERABLE_KINDS).optional(),
    }),
    ({ title, target, ticket, kind }) => commandArgs("deliverable add", [title, target], { ticket, kind }),
  ),
  progress_activity_add: commandTool(
    "Log activity",
    "activity add",
    z.object({ text: z.string(), ticket: ticketId("The ticket it's about").optional() }),
    ({ text, ticket }) => commandArgs("activity add", [text], { ticket }),
  ),
  progress_ticker: commandTool("Set ticker", "ticker set", z.object({ text: z.string() }), ({ text }) => commandArgs("ticker set", [text])),
  progress_finish: commandTool("Finish run", "finish", z.object({ outcome: z.string().describe("One line") }), ({ outcome }) =>
    commandArgs("finish", [outcome]),
  ),
  paseo_progress: agentTool({
    title: "Progress",
    description: [
      "Record progress for this worktree on the Progress panel in Paseo. Works like the paseo-progress command:",
      'pass its arguments as a list, like ["ticket", "add", "Fix login", "--estimate", "30"].',
      'Pass ["--help"] to list the commands, or add "--help" after any command for its options.',
    ].join(" "),
    input: z.object({ args: z.array(z.string()).min(1).describe("Arguments for paseo-progress, one per item") }),
    // install-launcher writes a program wherever it's told, such as a git hook,
    // so only the user installs it. Every other command writes only in
    // Progress's own folder and the run-history folder the user chose.
    execute: async ({ args }, context) =>
      args[0] === "install-launcher"
        ? {
            text: "Agents can't install the paseo-progress command. The user installs it with Install command in the Progress panel.",
            isError: true,
          }
        : run(args, context),
  }),
};

export const progressTools: AgentToolDefinition[] = PROGRESS_TOOL_NAMES.map((name) => ({ name, ...tools[name] }));

// The tools alone don't say when to use them, and Claude Code shows only their
// names until an agent loads one, so long jobs often went unrecorded. This
// note says when, in the agent's own instructions.
export const PROGRESS_PROMPT = [
  "The user follows your work on the Progress panel in Paseo; it is how they can tell what you are doing.",
  "When a job takes more than about five steps or 30 minutes, or makes files for them to look at, keep it there with the progress_* tools:",
  "progress_start when the job begins, progress_ticker on each new step,",
  "progress_deliverable_add as each file is made, and progress_finish with a one-line outcome at the end.",
  "Skip it for answers, lookups and small edits. If you were started for part of a larger job, follow that job's instructions on who keeps the panel.",
].join(" ");

export function attachProgressTools(server: PluginServerContext): void {
  server.addHook("agent.open.before", async ({ request }, { paseo }) => ({
    ...request,
    tools: [...request.tools, ...progressTools],
    ...((await getsNote(request, paseo)) ? { appendSystemPrompt: [...(request.appendSystemPrompt ?? []), PROGRESS_PROMPT] } : {}),
  }));
}

// Helpers hidden from tabs and history-only opens run no job of their own. An
// agent that won't get the tools (Enable Paseo tools off) can't follow the note.
// ZCode fails to open with any system prompt, and Paseo 0.21 marks every plugin
// provider as taking one, so request.capabilities can't tell.
async function getsNote(request: { background?: boolean; purpose?: string; provider: string }, paseo: PluginHandlerContext["paseo"]): Promise<boolean> {
  if (request.background || request.purpose !== "interactive" || request.provider === "zcode") return false;
  return (await toolsState(paseo).catch(() => "off")) === "on";
}

// Tools reach agents only while the host's "Enable Paseo tools" setting is on,
// which needs Paseo's tools (mcp.enabled) on as well.
export async function toolsState(paseo: PluginHandlerContext["paseo"]): Promise<ToolsState> {
  const { config } = await paseo.config.get();
  return config.mcp.enabled !== false && config.mcp.injectIntoAgents ? "on" : "off";
}

export async function handleToolsStatus(_input: unknown, { paseo }: PluginHandlerContext): Promise<{ state: ToolsState }> {
  return { state: await toolsState(paseo) };
}
