import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import React from "react";
import { Text, View } from "react-native";
import type { TicketProgress } from "../shared/dashboard";
import { formatClientAgo, formatClientPercent } from "./i18n";
import { useProgressLanguage } from "./language";

type Colors = PluginWorkspacePanelProps["theme"]["colors"];

// How far a job on the ticket says it is, filling the bar.
export function ReportedBar({ colors, percent, height }: { colors: Colors; percent: number; height: number }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ height, borderRadius: height / 2, overflow: "hidden", backgroundColor: colors.surface2 }}
    >
      <View style={{ width: `${percent}%`, height: "100%", backgroundColor: colors.accent }} />
    </View>
  );
}

// Under the ticket's title in the list: a bar across the row, then
// "64.3% · Step 23400/36400". Muted like the row's other lines, so the title leads.
export function ReportedProgressLine({ colors, progress }: { colors: Colors; progress: TicketProgress }) {
  const { locale } = useProgressLanguage();
  const percent = progress.percent !== undefined ? formatClientPercent(locale, progress.percent) : null;
  const line = { color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 } as const;
  return (
    <View style={{ gap: 2 }}>
      {progress.percent !== undefined ? (
        <View style={{ paddingVertical: 4 }}>
          <ReportedBar colors={colors} percent={progress.percent} height={4} />
        </View>
      ) : null}
      {percent || progress.detail ? (
        <Text numberOfLines={1} style={{ ...line, fontVariant: ["tabular-nums"] }}>
          {percent ? <Text style={{ color: colors.foreground }}>{percent}</Text> : null}
          {percent && progress.detail ? " · " : null}
          {progress.detail}
        </Text>
      ) : null}
    </View>
  );
}

// The ticket dialog's summary: the percent large, a full-width bar, the
// job's own line, and when it last reported.
export function ReportedProgressPanel({ colors, progress, now }: { colors: Colors; progress: TicketProgress; now: number }) {
  const { messages: m, locale } = useProgressLanguage();
  return (
    <View style={{ gap: 8 }}>
      {progress.percent !== undefined ? (
        <Text
          accessibilityLabel={m.reportedProgress(formatClientPercent(locale, progress.percent))}
          style={{ color: colors.foreground, fontSize: 28, lineHeight: 32, fontWeight: "600", fontVariant: ["tabular-nums"] }}
        >
          {formatClientPercent(locale, progress.percent)}
        </Text>
      ) : null}
      {progress.percent !== undefined ? (
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(progress.percent) }}>
          <ReportedBar colors={colors} percent={progress.percent} height={10} />
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Text style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: 13, lineHeight: 18 }}>{progress.detail ?? ""}</Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{m.reportedAgo(formatClientAgo(locale, progress.at, now))}</Text>
      </View>
    </View>
  );
}
