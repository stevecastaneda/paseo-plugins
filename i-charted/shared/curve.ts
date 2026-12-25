/*! Curve and scale from T3 Code, (c) 2026 T3 Tools Inc., MIT: LICENSE-t3code. */

export type Point = { x: number; y: number };

function monotoneTangents(points: Point[]): number[] {
  const slopes = points.slice(1).map((point, index) => (point.y - points[index].y) / (point.x - points[index].x));
  const tangents = points.map((_, index) => {
    if (index === 0) return slopes[0];
    if (index === points.length - 1) return slopes[index - 1];
    return slopes[index - 1] * slopes[index] <= 0 ? 0 : (slopes[index - 1] + slopes[index]) / 2;
  });
  slopes.forEach((slope, index) => {
    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      return;
    }
    const before = tangents[index] / slope;
    const after = tangents[index + 1] / slope;
    const magnitude = before ** 2 + after ** 2;
    if (magnitude <= 9) return;
    const scale = 3 / Math.sqrt(magnitude);
    tangents[index] = scale * before * slope;
    tangents[index + 1] = scale * after * slope;
  });
  return tangents;
}

function pair(x: number, y: number): string {
  return `${x.toFixed(2)},${y.toFixed(2)}`;
}

/** One point gives a line of no length, which round caps show as a dot. */
export function curvePath(points: Point[]): string {
  const start = `M${pair(points[0].x, points[0].y)}`;
  if (points.length === 1) return `${start}h0`;
  const tangents = monotoneTangents(points);
  const segments = points.slice(1).map((to, index) => {
    const from = points[index];
    const third = (to.x - from.x) / 3;
    const c1 = pair(from.x + third, from.y + tangents[index] * third);
    const c2 = pair(to.x - third, to.y - tangents[index + 1] * third);
    return `C${c1} ${c2} ${pair(to.x, to.y)}`;
  });
  return start + segments.join("");
}

export function niceScale(peak: number, smallestStep: number): { max: number; ticks: number[] } {
  if (peak <= 0) return { max: 1, ticks: [0] };
  const rawStep = peak / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const roundStep = normalized > 5 ? 10 : normalized > 2 ? 5 : normalized > 1 ? 2 : 1;
  const step = Math.max(roundStep * magnitude, smallestStep);
  const count = Math.ceil(peak / step - 1e-9);
  return { max: count * step, ticks: Array.from({ length: count + 1 }, (_, index) => index * step) };
}
