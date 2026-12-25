import type { PluginTimelineItem, PluginTimelineTransformResult } from "@getpaseo/plugin";
import { z } from "zod";
import { splitMessage } from "./message.ts";

export const TEXT_ROW = { kind: "chart-text", version: 1, schema: z.object({ text: z.string() }) } as const;
export const CHART_ROW = {
  kind: "chart",
  version: 1,
  schema: z.object({ word: z.string(), body: z.string(), state: z.enum(["writing", "written"]) }),
} as const;
export type ChartRowData = z.infer<typeof CHART_ROW.schema>;

/** Swaps the chart blocks in a reply for charts, and leaves every other reply to Paseo. */
export function chartsInReply(text: string, phase: "streaming" | "complete"): PluginTimelineTransformResult | undefined {
  const parts = splitMessage(text);
  if (!parts) return undefined;
  return {
    items: parts.map((part, index): PluginTimelineItem => {
      if (part.type === "text") return { type: "plugin", id: `text-${index}`, kind: TEXT_ROW.kind, version: TEXT_ROW.version, data: { text: part.text } };
      const state = part.closed || phase === "complete" ? "written" : "writing";
      return { type: "plugin", id: `chart-${index}`, kind: CHART_ROW.kind, version: CHART_ROW.version, data: { word: part.word, body: part.body, state } };
    }),
  };
}
