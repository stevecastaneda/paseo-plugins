import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type ChartData, readBlock, readChart } from "../shared/chart.ts";
import type { ChartRowData } from "../shared/rows.ts";
import { Chart } from "./chart.tsx";
import { type Look, lookOf } from "./look.ts";

export function TextRow({ item }: PluginTimelineItemProps<{ text: string }>) {
  return <Markdown>{item.data.text}</Markdown>;
}

function read(word: string, body: string): ChartData | string {
  try {
    return readChart(word, body);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function Figure({ title, look, children }: { title: string; look: Look; children: ReactNode }) {
  return (
    <View testID="i-charted-chart" style={{ gap: 12, paddingVertical: 12 }}>
      {title ? <Text style={{ color: look.colors.foreground, fontSize: look.body, lineHeight: look.body * 1.5, fontWeight: "500" }}>{title}</Text> : null}
      {children}
    </View>
  );
}

function Numbers({ table, look }: { table: string; look: Look }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} hitSlop={13} style={{ alignSelf: "flex-start" }}>
        {({ hovered }: { pressed: boolean; hovered?: boolean }) => (
          <Text style={{ color: hovered ? look.colors.foreground : look.colors.foregroundMuted, fontSize: look.small, lineHeight: look.small * 1.5 }}>
            {open ? "Hide numbers" : "Show numbers"}
          </Text>
        )}
      </Pressable>
      {open ? <Markdown>{table}</Markdown> : null}
    </View>
  );
}

export function ChartRow({ item, theme }: PluginTimelineItemProps<ChartRowData>) {
  const { word, body, state } = item.data;
  const look = useMemo(() => lookOf(theme), [theme]);
  const block = useMemo(() => readBlock(body), [body]);
  const chart = useMemo(() => (state === "written" ? read(word, body) : null), [word, body, state]);
  const caption = { color: look.colors.foregroundMuted, fontSize: look.small, lineHeight: look.small * 1.5 };
  const table = block.table.join("\n");

  if (chart === null) {
    return (
      <Figure title={block.title} look={look}>
        <Text style={caption}>Drawing the chart…</Text>
      </Figure>
    );
  }
  if (typeof chart === "string") {
    return (
      <Figure title={block.title} look={look}>
        <Markdown>{table || `\`\`\`\`\n${body}\n\`\`\`\``}</Markdown>
        <Text style={caption}>Couldn’t draw this chart: {chart}</Text>
      </Figure>
    );
  }
  return (
    <Figure title={chart.title} look={look}>
      <Chart data={chart} look={look} />
      {chart.kind === "line" || chart.kind === "bars" ? <Numbers table={table} look={look} /> : null}
    </Figure>
  );
}
