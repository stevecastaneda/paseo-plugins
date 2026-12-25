export type Amount = { text: string; value: number; currency: string; unit: string };

const AMOUNT = /^[~≈<>≤≥]?\s*(?<sign>[-−–+]?)(?<currency>[$€£]?)(?<digits>\d[\d,]*(?:\.\d+)?|\.\d+)(?<scale>[KMBT](?![A-Za-z]))?(?<unit>\D*)$/u;
const SCALES: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

function plain(value: number): string {
  return Number(value.toPrecision(4)).toLocaleString("en-US");
}

/** Written out because phones don't all shorten numbers the same way. */
function compact(value: number): string {
  const [letter = "", size = 1] =
    Object.entries(SCALES)
      .reverse()
      .find(([, scale]) => value >= scale) ?? [];
  return plain(value / size) + letter;
}

export function readAmount(text: string): Amount | null {
  const parts = AMOUNT.exec(text.trim())?.groups;
  if (!parts) return null;
  const size = Number(parts.digits.replaceAll(",", "")) * (SCALES[parts.scale] ?? 1);
  const negative = parts.sign !== "" && parts.sign !== "+";
  return { text: text.trim(), value: negative ? -size : size, currency: parts.currency, unit: parts.unit };
}

export function isBlank(text: string): boolean {
  return /^(?:[-–—]|n\/a)?$/i.test(text.trim());
}

export function isNumberColumn(texts: string[]): boolean {
  const filled = texts.filter((text) => !isBlank(text));
  return filled.length > 0 && filled.every(readAmount);
}

function shortUnit({ unit }: Amount): string {
  return unit.trim().length > 2 ? "" : unit;
}

export function tickText(value: number, sample: Amount): string {
  if (value === 0) return "0";
  const unit = shortUnit(sample);
  return `${sample.currency}${(unit ? plain : compact)(value)}${unit}`;
}
