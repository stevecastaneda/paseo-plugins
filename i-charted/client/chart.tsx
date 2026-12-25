import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useMemo, useState } from "react";
import { Platform, Pressable, Text, View, type TextStyle } from "react-native";
import type { ChartData } from "../shared/chart.ts";
import { type Scale, drawingOf, scaleOf, scaleWithoutAxis } from "../shared/drawing.ts";
import { tickText } from "../shared/numbers.ts";
import type { Look } from "./look.ts";

const HEIGHT = 200;
const LABEL_ROOM = 20;
const TIP_GAP = 12;
const WIDEST_BAR = 72;

type Props = { data: ChartData; look: Look };

function muted({ colors, small }: Look): TextStyle {
  return { color: colors.foregroundMuted, fontSize: small, lineHeight: small * 1.5, fontVariant: ["tabular-nums"] };
}

/** Text can't be measured before it is drawn, so this errs wide. */
function widthOf(texts: string[], { small }: Look): number {
  return Math.ceil(Math.max(0, ...texts.map((text) => text.length)) * small * 0.7);
}

function Key({ color, children, look }: { color?: string; children: ReactNode; look: Look }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%" }}>
      {color ? <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: color }} /> : null}
      <Text style={[muted(look), { flexShrink: 1 }]}>{children}</Text>
    </View>
  );
}

function Dashes({ look }: { look: Look }) {
  return (
    <View style={{ flexDirection: "row", gap: 2 }}>
      {[0, 1, 2].map((dash) => (
        <View key={dash} style={{ width: 4, height: 1, backgroundColor: look.ink(0.7) }} />
      ))}
    </View>
  );
}

function Legend({ data: { series, goal, band }, look }: Props) {
  if (series.length < 2 && !goal && !band) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 4 }}>
      {series.map(({ name }, index) => (
        <Key key={index} color={look.series[index]} look={look}>
          {name}
        </Key>
      ))}
      {goal ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Dashes look={look} />
          <Text style={muted(look)}>{goal.text}</Text>
        </View>
      ) : null}
      {band ? (
        <Key color={look.ink(0.16)} look={look}>
          {band.text}
        </Key>
      ) : null}
    </View>
  );
}

function Tip({ data, row, at, width, look }: Props & { row: number; at: number; width: number }) {
  const { colors, small, body } = look;
  const side = at > width / 2 ? { right: width - at + TIP_GAP } : { left: at + TIP_GAP };
  return (
    <>
      <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: at, width: 1, backgroundColor: colors.foregroundMuted }} />
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 8,
          ...side,
          minWidth: 144,
          maxWidth: Math.max(144, width / 2),
          paddingVertical: 8,
          paddingHorizontal: 12,
          gap: 4,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 12,
          backgroundColor: colors.surface0,
          boxShadow: "0px 8px 16px -4px rgba(0, 0, 0, 0.3)",
        }}
      >
        <Text style={{ color: colors.foreground, fontSize: small, lineHeight: body * 1.5 }}>{data.labels[row]}</Text>
        {data.series.map(({ name, amounts }, index) => (
          <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: look.series[index] }} />
            <Text numberOfLines={1} style={[muted(look), { flex: 1 }]}>
              {name}
            </Text>
            <Text style={[muted(look), { color: colors.foreground }]}>{amounts[row]?.text ?? "No data"}</Text>
          </View>
        ))}
      </View>
    </>
  );
}

function nearest(centers: number[], at: number): number {
  return centers.reduce((best, center, row) => (Math.abs(center - at) < Math.abs(centers[best] - at) ? row : best), 0);
}

/** Follows a mouse. A finger taps to see a row's numbers and taps it again to put them away. */
function Pointer({ centers, row, onRow }: { centers: number[]; row: number | null; onRow(row: number | null): void }) {
  return (
    <Pressable
      accessible={false}
      focusable={false}
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      onPointerMove={({ nativeEvent }) => {
        if (Platform.OS === "web" && nativeEvent.pointerType === "mouse") onRow(nearest(centers, nativeEvent.offsetX));
      }}
      onHoverOut={() => onRow(null)}
      onPress={({ nativeEvent }) => {
        if ((nativeEvent as { pointerType?: string }).pointerType === "mouse") return;
        // A browser's click has no locationX.
        const at = nativeEvent.locationX ?? (nativeEvent as unknown as { offsetX: number }).offsetX;
        const tapped = nearest(centers, at);
        onRow(tapped === row ? null : tapped);
      }}
    />
  );
}

function Names({ labels, centers, width, look }: { labels: string[]; centers: number[]; width: number; look: Look }) {
  const room = width / labels.length;
  const text = muted(look);
  if (widthOf(labels, look) + 8 <= room) {
    return (
      <View style={{ height: LABEL_ROOM, width }}>
        {labels.map((label, row) => {
          const left = Math.min(Math.max(0, centers[row] - room / 2), width - room);
          const align = centers[row] === 0 ? "left" : centers[row] === width ? "right" : "center";
          return (
            <Text key={row} numberOfLines={1} style={[text, { position: "absolute", left, width: room, textAlign: align }]}>
              {label}
            </Text>
          );
        })}
      </View>
    );
  }
  const last = labels.length - 1;
  return (
    <View style={{ height: LABEL_ROOM, width, flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
      {[labels[0], labels[last]].map((label, index) => (
        <Text key={index} numberOfLines={1} style={[text, { flexShrink: 1 }]}>
          {label}
        </Text>
      ))}
    </View>
  );
}

function Bars({ data, scale, width, labeled, look }: Props & { scale: Scale; width: number; labeled: boolean }) {
  const room = width / data.labels.length;
  const padding = Math.min(16, Math.max(1, room * (data.series.length > 1 ? 0.1 : 0.04)));
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, flexDirection: "row" }}>
      {data.labels.map((_, row) => (
        <View key={row} style={{ width: room, paddingHorizontal: padding, flexDirection: "row", alignItems: "flex-end", justifyContent: "center", gap: 2 }}>
          {data.series.map(({ amounts }, index) => {
            const amount = amounts[row];
            return (
              <View key={index} style={{ flex: 1, maxWidth: WIDEST_BAR }}>
                {labeled && amount ? (
                  <Text numberOfLines={1} style={[muted(look), { alignSelf: "center", marginHorizontal: -padding, marginBottom: 4 }]}>
                    {amount.text}
                  </Text>
                ) : null}
                {amount ? (
                  <View
                    style={{
                      height: Math.max(1, (amount.value / scale.max) * HEIGHT),
                      borderTopLeftRadius: 4,
                      borderTopRightRadius: 4,
                      backgroundColor: look.series[index],
                    }}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function Plot({ data, look }: Props) {
  const [outer, setOuter] = useState(0);
  const [row, setRow] = useState<number | null>(null);
  const count = data.labels.length;
  const isLine = data.kind === "line";
  const [only] = data.series;
  const labeled =
    !isLine &&
    data.series.length === 1 &&
    widthOf(
      only.amounts.map((amount) => amount?.text ?? ""),
      look,
    ) +
      4 <=
      outer / count;
  const scale = useMemo(() => (labeled ? scaleWithoutAxis(data) : scaleOf(data)), [data, labeled]);
  const ticks = labeled ? [] : scale.ticks.map((value) => tickText(value, data.unitSample));
  const gutter = labeled ? 0 : widthOf(ticks, look) + 8;
  const width = Math.max(0, outer - gutter);
  const centers = data.labels.map((_, index) => (isLine ? index / (count - 1) : (index + 0.5) / count) * width);
  const drawing = useMemo(
    () => (width > 0 ? drawingOf(data, scale, { series: look.series, ink: look.colors.foreground }, width, HEIGHT) : null),
    [data, scale, look, width],
  );
  const { small } = look;
  const top = labeled ? small * 1.5 + 4 : small;

  return (
    <View
      accessible
      role="img"
      aria-label={`${isLine ? "Line" : "Bar"} chart${data.title ? `: ${data.title}` : ""}`}
      onLayout={({ nativeEvent }) => setOuter(Math.floor(nativeEvent.layout.width))}
      style={{ height: top + HEIGHT + 4 + LABEL_ROOM }}
    >
      {width > 0 ? (
        <View style={{ marginLeft: gutter, marginTop: top, width }}>
          <View style={{ width, height: HEIGHT, marginBottom: 4 }}>
            {scale.ticks.map((value, index) => (
              <View key={value} pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: (value / scale.max) * HEIGHT }}>
                {labeled ? null : (
                  <Text
                    numberOfLines={1}
                    style={[muted(look), { position: "absolute", right: width + 8, bottom: small * -0.75, width: gutter - 8, textAlign: "right" }]}
                  >
                    {ticks[index]}
                  </Text>
                )}
                <View style={{ height: 1, backgroundColor: look.ink(0.08) }} />
              </View>
            ))}
            {isLine ? null : <Bars data={data} scale={scale} width={width} labeled={labeled} look={look} />}
            {drawing ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: drawing.offset,
                  left: drawing.offset,
                  width: drawing.size,
                  height: HEIGHT - drawing.offset * 2,
                  overflow: "hidden",
                }}
              >
                <View style={{ width: drawing.size, height: drawing.size, flexShrink: 0 }}>
                  <Icon icon={{ svg: drawing.svg }} size={drawing.size} />
                </View>
              </View>
            ) : null}
            {row === null ? null : <Tip data={data} row={row} at={centers[row]} width={width} look={look} />}
            <Pointer centers={centers} row={row} onRow={setRow} />
          </View>
          <Names labels={data.labels} centers={centers} width={width} look={look} />
        </View>
      ) : null}
    </View>
  );
}

function percent(part: number): string {
  return part > 0 && part < 0.005 ? "<1%" : `${Math.round(part * 100)}%`;
}

function Share({ data, look }: Props) {
  const amounts = data.series[0].amounts.map((amount) => amount?.value ?? 0);
  const total = amounts.reduce((sum, value) => sum + value, 0);
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 2, height: 8, borderRadius: 4, overflow: "hidden" }}>
        {amounts.map((value, index) =>
          value > 0 ? (
            <View key={index} style={{ flexGrow: value / total, flexBasis: 0, minWidth: 4, borderRadius: 2, backgroundColor: look.series[index] }} />
          ) : null,
        )}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 4 }}>
        {data.labels.map((label, index) => (
          <Key key={index} color={look.series[index]} look={look}>
            {label} <Text style={{ color: look.colors.foreground }}>{data.series[0].amounts[index]?.text}</Text> {percent(amounts[index] / total)}
          </Key>
        ))}
      </View>
    </View>
  );
}

function Rank({ data, look }: Props) {
  const { amounts } = data.series[0];
  const peak = Math.max(...amounts.map((amount) => amount?.value ?? 0));
  const { colors, body, series } = look;
  return (
    <View style={{ gap: 12 }}>
      {data.labels.map((label, row) => (
        <View key={row} style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", gap: 16 }}>
            <Text style={{ flex: 1, color: colors.foreground, fontSize: body, lineHeight: body * 1.5 }}>{label}</Text>
            <Text style={{ color: colors.foreground, fontSize: body, lineHeight: body * 1.5, fontVariant: ["tabular-nums"] }}>
              {amounts[row]?.text ?? "No data"}
            </Text>
          </View>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: look.ink(0.08) }}>
            <View style={{ width: `${((amounts[row]?.value ?? 0) / peak) * 100}%`, height: 4, borderRadius: 2, backgroundColor: series[0] }} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function Chart(props: Props) {
  const { kind } = props.data;
  if (kind === "share") return <Share {...props} />;
  if (kind === "rank") return <Rank {...props} />;
  return (
    <View style={{ gap: 8 }}>
      <Legend {...props} />
      <Plot {...props} />
    </View>
  );
}
