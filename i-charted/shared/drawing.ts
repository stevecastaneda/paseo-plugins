import type { ChartData } from "./chart.ts";
import { curvePath, niceScale, type Point } from "./curve.ts";
import type { Amount } from "./numbers.ts";

export type Scale = { ticks: number[]; max: number };

function peakOf({ series, goal, band }: ChartData): number {
  const values = series.flatMap(({ amounts }) => amounts.map((amount) => amount?.value ?? 0));
  return Math.max(...values, goal?.value ?? 0, band?.to ?? 0);
}

export function scaleOf(data: ChartData): Scale {
  const whole = data.series.every(({ amounts }) => amounts.every((amount) => Number.isInteger(amount?.value ?? 0)));
  return niceScale(peakOf(data), whole ? 1 : 0);
}

/** For bars that carry their own numbers: the tallest fills the plot. */
export function scaleWithoutAxis(data: ChartData): Scale {
  return { max: peakOf(data) || 1, ticks: [0] };
}

function runs(amounts: (Amount | null)[], toPoint: (index: number, value: number) => Point): Point[][] {
  const found: Point[][] = [];
  let run: Point[] = [];
  for (const [index, amount] of amounts.entries()) {
    if (!amount) {
      run = [];
      continue;
    }
    if (run.length === 0) found.push(run);
    run.push(toPoint(index, amount.value));
  }
  return found;
}

function totalOf({ amounts }: ChartData["series"][number]): number {
  return amounts.reduce((sum, amount) => sum + (amount?.value ?? 0), 0);
}

const STEP = 16;
/** Room around the plot, so a line along its edge keeps its full width. */
const EDGE = 4;

export type Drawing = { svg: string; size: number; offset: number };

/**
 * The band, the lines and the goal as one square SVG whose top holds the plot: Paseo's Icon draws
 * SVG on every platform, but only square. Paseo keeps every SVG it has drawn, so the width goes in
 * steps and the drawing is scaled the rest of the way: resizing a window makes a few, not hundreds.
 */
export function drawingOf(data: ChartData, scale: Scale, colors: { series: string[]; ink: string }, width: number, height: number): Drawing | null {
  const { goal, band } = data;
  const isLine = data.kind === "line";
  if (!isLine && !goal && !band) return null;
  const drawn = Math.max(STEP, Math.round(width / STEP) * STEP);
  const zoom = width / drawn;
  const tall = height / zoom;
  const y = (value: number) => tall - (value / scale.max) * tall;
  const marks: string[] = [];

  if (band) marks.push(`<rect x="0" y="${y(band.to)}" width="${drawn}" height="${y(band.from) - y(band.to)}" fill="${colors.ink}" fill-opacity="0.06"/>`);
  if (isLine) {
    const last = data.labels.length - 1;
    const curves = data.series
      .map((one, index) => ({ one, color: colors.series[index] }))
      .sort((a, b) => totalOf(b.one) - totalOf(a.one))
      .flatMap(({ one, color }) =>
        runs(one.amounts, (index, value) => ({ x: (index / last) * drawn, y: y(value) })).map((run) => ({ color, start: run[0].x, curve: curvePath(run) })),
      );
    for (const { color, start, curve } of curves) marks.push(`<path d="${curve}V${tall}H${start}Z" fill="${color}" fill-opacity="0.12"/>`);
    for (const { color, curve } of curves) marks.push(`<path d="${curve}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round"/>`);
  }
  if (goal) marks.push(`<path d="M0,${y(goal.value)}H${drawn}" stroke="${colors.ink}" stroke-opacity="0.55" stroke-dasharray="4 3"/>`);

  const side = drawn + EDGE * 2;
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-EDGE} ${-EDGE} ${side} ${side}">${marks.join("")}</svg>`,
    size: side * zoom,
    offset: -EDGE * zoom,
  };
}
