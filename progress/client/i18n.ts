import type { Dashboard, HeadlinePart } from "../shared/dashboard";
import type { LanguagePreference } from "../shared/settings";
import type { TimelineLabel } from "../shared/ticket-story";
import type { ProgressMessages } from "./messages";
import { messages as en } from "./locales/en";
import { messages as es } from "./locales/es";
import { messages as ko } from "./locales/ko";
import { messages as zhCN } from "./locales/zh-CN";
import { messages as zhTW } from "./locales/zh-TW";

export type { ProgressMessages } from "./messages";
export type ProgressLocale = "en" | "es" | "ko" | "zh-CN" | "zh-TW";

export function systemLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return "en";
  }
}

export function resolveLocale(preference: LanguagePreference, system = systemLocale()): ProgressLocale {
  if (preference !== "system") return preference;
  const [language, ...rest] = system.replaceAll("_", "-").toLowerCase().split("-");
  if (language === "es") return "es";
  if (language === "ko") return "ko";
  // Extensions like "-u-nu-hanidec" say nothing about the script.
  const singleton = rest.findIndex((part) => part.length === 1);
  const subtags = singleton === -1 ? rest : rest.slice(0, singleton);
  if (language !== "zh") return "en";
  // A script tag beats the region: zh-Hans-HK is Simplified, zh-Hant-CN is Traditional.
  if (subtags.includes("hans")) return "zh-CN";
  if (subtags.includes("hant")) return "zh-TW";
  if (subtags.length === 0 || subtags.some((part) => ["cn", "sg"].includes(part))) return "zh-CN";
  return subtags.some((part) => ["tw", "hk", "mo"].includes(part)) ? "zh-TW" : "en";
}

const MESSAGES: Record<ProgressLocale, ProgressMessages> = { en, es, ko, "zh-CN": zhCN, "zh-TW": zhTW };

export function messagesFor(locale: ProgressLocale): ProgressMessages {
  return MESSAGES[locale];
}

export function formatClientMinutes(locale: ProgressLocale, totalMin: number): string {
  const m = messagesFor(locale);
  const whole = Math.max(0, Math.floor(totalMin));
  if (whole < 1) return m.lessThanMinute;
  const hours = Math.floor(whole / 60);
  const minutes = whole % 60;
  return !hours ? m.minutes(minutes) : minutes ? m.hoursMinutes(hours, minutes) : m.hours(hours);
}

export function formatClientWorkDone(locale: ProgressLocale, doneMin: number, totalMin: number, tookMin?: number): string {
  if (tookMin !== undefined) return formatClientMinutes(locale, tookMin);
  const m = messagesFor(locale);
  return m.workDone(doneMin < 1 ? m.zeroMinutes : formatClientMinutes(locale, doneMin), formatClientMinutes(locale, totalMin));
}

export function formatClientClock(locale: ProgressLocale, iso: string): string {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function formatClientTimeOfDay(locale: ProgressLocale, iso: string, nowMs: number): string {
  const date = new Date(iso);
  const now = new Date(nowMs);
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return sameDay ? new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(date) : formatClientClock(locale, iso);
}

export function formatClientAgo(locale: ProgressLocale, iso: string, nowMs: number): string {
  const m = messagesFor(locale);
  const minutes = (nowMs - Date.parse(iso)) / 60_000;
  return minutes < 1 ? m.justNow : m.ago(formatClientMinutes(locale, minutes));
}

// "73%" or "71.4%", in the locale's digits.
export function formatClientPercent(locale: ProgressLocale, percent: number): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(percent / 100);
}

// When a job expects to be done: how long is left ("16m left", or "due 3m ago"
// once past) and the clock time ("done around 4:10 PM").
export function formatClientEta(locale: ProgressLocale, iso: string, nowMs: number): { left: string; around: string; past: boolean } {
  const m = messagesFor(locale);
  const minutes = (Date.parse(iso) - nowMs) / 60_000;
  const left = minutes >= 1 ? m.timeLeft(formatClientMinutes(locale, minutes)) : minutes > -1 ? m.dueNow : m.dueAgo(formatClientMinutes(locale, -minutes));
  return { left, around: m.doneAround(formatClientTimeOfDay(locale, iso, nowMs)), past: minutes <= -1 };
}

export function clientHeadline(locale: ProgressLocale, dashboard: Dashboard): HeadlinePart[] {
  const m = messagesFor(locale);
  const counted = dashboard.tickets.filter((ticket) => ticket.status !== "skipped");
  const done = counted.filter((ticket) => ticket.status === "done").length;
  const parts: HeadlinePart[] = [{ text: m.headlineDone(done, counted.length, dashboard.run?.itemLabel ?? "Ticket"), tone: "normal" }];
  if (dashboard.questions.open.length) parts.push({ text: m.questionsWaiting(dashboard.questions.open.length), tone: "normal" });
  if (dashboard.stuck.length) parts.push({ text: m.stuckCount(dashboard.stuck.length), tone: "danger" });
  return parts;
}

export function timelineLabel(m: ProgressMessages, label: TimelineLabel): string {
  switch (label.kind) {
    case "added":
      return m.added;
    case "reset":
      return m.resetStatus;
    case "stage":
      return m.stageLabel(label.stage);
    case "status":
      return m.status[label.status];
    case "waiting":
      return m.waitingForTicket(label.id);
  }
}
