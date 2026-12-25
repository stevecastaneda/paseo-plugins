import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ChartRow, TextRow } from "./client/rows.tsx";
import { CHART_ROW, TEXT_ROW, chartsInReply } from "./shared/rows.ts";

export default function contribute(client: PluginClientContext) {
  const stops = [
    client.addTimelineTransformer({
      id: "charts",
      query: { itemType: "assistant_message" },
      transform: ({ item, phase }) => chartsInReply(item.text, phase),
    }),
    client.addTimelineRenderer({ ...TEXT_ROW, Component: TextRow }),
    client.addTimelineRenderer({ ...CHART_ROW, Component: ChartRow }),
  ];
  return () => {
    for (const stop of stops) void stop();
  };
}
