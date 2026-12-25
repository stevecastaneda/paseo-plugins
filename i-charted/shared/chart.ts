import { type Amount, isBlank, isNumberColumn, readAmount } from "./numbers.ts";

export const KINDS = ["line", "bars", "share", "rank"] as const;
export type Kind = (typeof KINDS)[number];

export type Series = { name: string; amounts: (Amount | null)[] };
export type ChartData = {
  kind: Kind;
  title: string;
  labels: string[];
  series: Series[];
  unitSample: Amount;
  goal: { text: string; value: number } | null;
  band: { text: string; from: number; to: number } | null;
};

const MOST_SERIES = 6;
const MOST_PARTS = 6;
const MOST_ROWS = 400;
const ALSO_CALLED = new Map<string, Kind>([
  ["bar", "bars"],
  ["area", "line"],
  ["ranking", "rank"],
]);

function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) =>
      cell
        .replaceAll("\\|", "|")
        .replace(/\*\*|`/g, "")
        .trim(),
    );
}

function isDivider(cells: string[]): boolean {
  return cells.every((cell) => /^:?-+:?$/.test(cell));
}

function valuesIn(text: string): number[] {
  return (text.match(/(?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:[KMBT](?![A-Za-z]))?/g) ?? []).flatMap((part) => readAmount(part)?.value ?? []);
}

type Block = { title: string; goal: string; band: string; table: string[] };

export function readBlock(body: string): Block {
  const block: Block = { title: "", goal: "", band: "", table: [] };
  for (const line of body.split("\n")) {
    const text = line.trim();
    if (text.startsWith("|")) block.table.push(text);
    const option = /^(title|goal|band):\s*(.*)$/i.exec(text);
    if (option) block[option[1].toLowerCase() as "title" | "goal" | "band"] = option[2];
  }
  return block;
}

/** Throws an Error whose message finishes "Couldn't draw this chart: ". */
export function readChart(word: string, body: string): ChartData {
  const kind = KINDS.find((one) => one === word) ?? ALSO_CALLED.get(word);
  if (!kind) throw new Error(`“${word}” isn’t a kind of chart. It takes ${KINDS.join(", ")}.`);
  const block = readBlock(body);
  const [head = [], ...rest] = block.table.map(cellsOf);
  const rows = rest.filter((row) => !isDivider(row));
  if (rows.length === 0) throw new Error("it needs a header row and at least one row of numbers.");
  if (rows.length > MOST_ROWS) throw new Error(`it has ${rows.length} rows, and a chart takes ${MOST_ROWS}.`);
  const uneven = rows.find((row) => row.length !== head.length);
  if (uneven) throw new Error(`row “${uneven[0]}” has ${uneven.length} cells and the header has ${head.length}.`);

  // A ranking may carry notes beside its number. The other kinds draw every column.
  const all = head.map((_, column) => column).slice(1);
  const columns = kind === "rank" ? all.filter((column) => isNumberColumn(rows.map((row) => row[column]))).slice(0, 1) : all;
  if (columns.length === 0) throw new Error("it has no column of numbers.");
  if (columns.length > MOST_SERIES) throw new Error(`it has ${columns.length} columns of numbers, and a chart takes ${MOST_SERIES}.`);

  const series = columns.map((column) => ({
    name: head[column],
    amounts: rows.map((row) => {
      const text = row[column];
      if (isBlank(text)) return null;
      const amount = readAmount(text);
      if (!amount) throw new Error(`“${text}” in row “${row[0]}” isn’t one number.`);
      if (amount.value < 0) throw new Error(`“${text}” is below zero, and charts start at zero.`);
      return amount;
    }),
  }));
  const amounts = series.flatMap((one) => one.amounts).filter((amount) => amount !== null);
  if (amounts.length === 0) throw new Error("it has no numbers.");
  const units = new Set(amounts.map(({ currency, unit }) => currency + unit.trim().replace(/(\w{2})s$/, "$1")));
  if (units.size > 1) throw new Error("its numbers use different units.");

  if (kind === "line" && rows.length < 2) throw new Error("a line needs at least two rows.");
  if (kind === "share") {
    if (series.length !== 1) throw new Error("a share chart takes one column of numbers.");
    if (rows.length > MOST_PARTS) throw new Error(`a share chart takes ${MOST_PARTS} parts.`);
    if (amounts.length < rows.length) throw new Error("a part has no number, so the shares would be wrong.");
  }
  if ((kind === "share" || kind === "rank") && amounts.every(({ value }) => value === 0)) throw new Error("every number is zero.");

  const goalValues = valuesIn(block.goal);
  const bandValues = valuesIn(block.band);
  const drawsMarks = kind === "line" || kind === "bars";
  return {
    kind,
    title: block.title,
    labels: rows.map((row) => row[0]),
    series,
    unitSample: amounts[0],
    goal: drawsMarks && goalValues.length === 1 ? { text: block.goal, value: goalValues[0] } : null,
    band: drawsMarks && bandValues.length === 2 ? { text: block.band, from: Math.min(...bandValues), to: Math.max(...bandValues) } : null,
  };
}
