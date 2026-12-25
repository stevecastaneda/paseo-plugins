import type { PluginTheme } from "@getpaseo/plugin";

/*! Series colors from T3 Code, (c) 2026 T3 Tools Inc., MIT: LICENSE-t3code. */
const ON_DARK = ["#2563eb", "#2dd4bf", "#fbbf24", "#c084fc", "#fb7185", "#a3e635"];
const ON_LIGHT = ["#2563eb", "#0d9488", "#d97706", "#9333ea", "#e11d48", "#4d7c0f"];

function channels(color: string): number[] {
  const hex = /^#([0-9a-f]{6})/i.exec(color)?.[1] ?? /^#([0-9a-f]{3})/i.exec(color)?.[1].replace(/./g, "$&$&");
  if (hex) return (hex.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  return (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
}

function isLight(color: string): boolean {
  const [red = 0, green = 0, blue = 0] = channels(color);
  return red * 0.299 + green * 0.587 + blue * 0.114 > 140;
}

export type Look = {
  colors: PluginTheme["colors"];
  series: string[];
  /** The foreground at an opacity. */
  ink(opacity: number): string;
  small: number;
  body: number;
};

export function lookOf(theme: PluginTheme): Look {
  const { colors, fontSize } = theme;
  const ink = channels(colors.foreground).join(", ");
  return {
    colors,
    series: isLight(colors.surface0) ? ON_LIGHT : ON_DARK,
    ink: (opacity) => `rgba(${ink}, ${opacity})`,
    small: fontSize?.sm ?? 12,
    body: fontSize?.base ?? 14,
  };
}
