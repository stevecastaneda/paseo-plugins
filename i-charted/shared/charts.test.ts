import assert from "node:assert/strict";
import { test } from "node:test";
import { CHART_PROMPT } from "../server/prompt.ts";
import { readChart } from "./chart.ts";
import { drawingOf, scaleOf } from "./drawing.ts";
import { splitMessage } from "./message.ts";
import { readAmount, tickText } from "./numbers.ts";
import { chartsInReply } from "./rows.ts";

const table = (...rows: string[]) => ["| Week | Signups |", "| --- | --- |", ...rows].join("\n");
const colors = { series: ["#111111", "#222222"], ink: "#ffffff" };

test("the example agents are taught draws a chart with a goal", () => {
  const example = splitMessage(CHART_PROMPT)?.find((part) => part.type === "chart");
  assert.ok(example?.type === "chart");
  const chart = readChart(example.word, example.body);
  assert.equal(chart.title, "Signups per week");
  assert.equal(chart.goal?.value, 120);
  assert.deepEqual(
    chart.series.map(({ name, amounts }) => [name, amounts.map((amount) => amount?.value)]),
    [
      ["Organic", [64, 82]],
      ["Ads", [21, 34]],
    ],
  );
});

test("a reply without a chart stays Paseo's", () => {
  assert.equal(chartsInReply("Use `chart` here.\n\n```ts\nconst a = 1;\n```", "complete"), undefined);
  assert.equal(chartsInReply("```charts\nx\n```", "complete"), undefined);
});

test("text and charts keep their order, and a chart inside another code block stays code", () => {
  const quoted = "````md\n```chart line\n| a | b |\n```\n````";
  const parts = splitMessage(`Before\n\n${quoted}\n\n\`\`\`chart bars\n${table("| A | 1 |")}\n\`\`\`\n\nAfter`);
  assert.deepEqual(
    parts?.map((part) => part.type),
    ["text", "chart", "text"],
  );
  assert.ok(parts?.[0].type === "text" && parts[0].text.endsWith(quoted));
});

test("an unfinished block waits while the reply streams, then draws", () => {
  const reply = `Here:\n\`\`\`chart line\n${table("| A | 1 |", "| B | 2 |")}`;
  const stateIn = (phase: "streaming" | "complete") => JSON.stringify(chartsInReply(reply, phase)?.items[1]);
  assert.match(stateIn("streaming"), /"writing"/);
  assert.match(stateIn("complete"), /"written"/);
});

function refuses(kind: string, body: string, why: RegExp): void {
  assert.throws(() => readChart(kind, body), why);
}

test("numbers a chart can't show honestly are refused", () => {
  refuses("line", table("| A | -4 |", "| B | 2 |"), /below zero/);
  refuses("bars", table("| A | $4 |", "| B | 2% |"), /different units/);
  refuses("bars", table("| A | about four |"), /isn’t one number/);
  refuses("line", table("| A | 4 |"), /two rows/);
  refuses("share", table("| A | 4 |", "| B | |"), /no number/);
  refuses("pie", table("| A | 4 |"), /isn’t a kind/);
  refuses("constructor", table("| A | 4 |"), /isn’t a kind/);
  refuses("line", "", /header row/);
});

test("a missing number leaves a gap in the line", () => {
  const chart = readChart("line", table("| A | 1 |", "| B | 2 |", "| C | |", "| D | 3 |", "| E | 4 |"));
  const lines = drawingOf(chart, scaleOf(chart), colors, 320, 200)?.svg.match(/stroke-width/g);
  assert.equal(lines?.length, 2);
});

test("a small change of width reuses the same drawing", () => {
  const chart = readChart("line", table("| A | 1 |", "| B | 2 |"));
  const at = (width: number) => drawingOf(chart, scaleOf(chart), colors, width, 200);
  assert.ok((at(327)?.size ?? 0) > (at(320)?.size ?? 0));
  assert.match(at(327)?.svg ?? "", /viewBox="-4 -4 328 328"/);
});

test("a ranking takes the first column of numbers and skips notes", () => {
  const chart = readChart("rank", "| Page | Note | Views |\n| --- | --- | --- |\n| Home \\| US | new | 1.2K |\n| Rates | old | 800 |");
  assert.deepEqual(chart.labels, ["Home | US", "Rates"]);
  assert.deepEqual(chart.series[0].name, "Views");
});

test("axis numbers shorten the same way on every device", () => {
  const sample = readAmount("$12,450");
  assert.ok(sample);
  assert.deepEqual(
    [0, 500, 5000, 1_500_000].map((value) => tickText(value, sample)),
    ["0", "$500", "$5K", "$1.5M"],
  );
});
