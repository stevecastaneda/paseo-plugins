export type Part = { type: "text"; text: string } | { type: "chart"; word: string; body: string; closed: boolean };

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/** Splits a reply at its chart blocks, or returns null when it has none. A chart block shown inside another code block stays code. */
export function splitMessage(message: string): Part[] | null {
  const parts: Part[] = [];
  let text: string[] = [];
  let fence: { mark: string; chart: { word: string; body: string[] } | null } | null = null;

  function endText(): void {
    const joined = text.join("\n").trim();
    if (joined) parts.push({ type: "text", text: joined });
    text = [];
  }

  for (const line of message.split(/\r?\n/)) {
    const [, , mark = "", info = ""] = FENCE.exec(line) ?? [];
    if (fence) {
      const closes = mark.startsWith(fence.mark) && info.trim() === "";
      if (!fence.chart) text.push(line);
      else if (closes) parts.push({ type: "chart", word: fence.chart.word, body: fence.chart.body.join("\n"), closed: true });
      else fence.chart.body.push(line);
      if (closes) fence = null;
      continue;
    }
    const chart = mark ? /^\s*chart(?:\s+(\S+))?\s*$/i.exec(info) : null;
    if (chart) {
      endText();
      fence = { mark, chart: { word: (chart[1] ?? "").toLowerCase(), body: [] } };
      continue;
    }
    if (mark && !(mark[0] === "`" && info.includes("`"))) fence = { mark, chart: null };
    text.push(line);
  }
  if (fence?.chart) parts.push({ type: "chart", word: fence.chart.word, body: fence.chart.body.join("\n"), closed: false });
  endText();
  return parts.some((part) => part.type === "chart") ? parts : null;
}
