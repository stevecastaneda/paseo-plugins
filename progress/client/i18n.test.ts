import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { clientHarness } from "../../test-support/client-harness.mjs";
import type { Dashboard, Ticket } from "../shared/dashboard.ts";
import type { TimelineStep } from "../shared/ticket-story.ts";
import type { ProgressLocale } from "./i18n.ts";

const directory = fileURLToPath(new URL("..", import.meta.url));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test("explicit preferences override system locale and Chinese scripts take precedence over regions", () => {
  const { resolveLocale } = clientHarness(directory).load("client/i18n.ts");
  for (const system of ["es", "es-419", "es-MX", "es_CO", "ES-es", "es-AR-u-ca-gregory"]) assert.equal(resolveLocale("system", system), "es", system);
  for (const system of ["ko", "ko-KR", "ko_KR", "KO-kr", "ko-KR-u-ca-gregory"]) assert.equal(resolveLocale("system", system), "ko", system);
  for (const system of [
    "zh",
    "zh-CN",
    "zh-SG",
    "zh_SG",
    "zh-Hans",
    "zh-Hans-CN",
    "ZH-hans-sg",
    "zh-Hans-HK",
    "zh-Hans-TW",
    "zh-u-nu-hanidec",
    "zh-CN-u-ca-chinese",
  ])
    assert.equal(resolveLocale("system", system), "zh-CN", system);
  for (const system of ["zh-TW", "zh-Hant", "zh-Hant-TW", "zh_TW", "zh-HK", "zh-MO", "zh-Hant-CN", "zh-Hant-TW-u-nu-hanidec", "ZH-hant-sg"])
    assert.equal(resolveLocale("system", system), "zh-TW", system);
  for (const system of ["", "en-US", "fr-FR", "zh-US", "zh-US-x-hant"]) assert.equal(resolveLocale("system", system), "en", system);
  assert.equal(resolveLocale("en", "ko-KR"), "en");
  assert.equal(resolveLocale("en", "es-419"), "en");
  assert.equal(resolveLocale("es", "en-US"), "es");
  assert.equal(resolveLocale("en", "zh-CN"), "en");
  assert.equal(resolveLocale("ko", "en-US"), "ko");
  assert.equal(resolveLocale("zh-CN", "en-US"), "zh-CN");
  assert.equal(resolveLocale("zh-TW", "zh-CN"), "zh-TW");
});

test("display preferences and question behavior have separate documents and defaults", () => {
  const { displaySettings, questionSettings } = clientHarness(directory).load("shared/settings.ts");
  assert.equal(displaySettings.id, "display");
  assert.equal(displaySettings.scope, "host");
  assert.equal(questionSettings.id, "questions");
  assert.deepEqual(plain(displaySettings.schema.parse({})), { language: "system" });
  assert.deepEqual(plain(displaySettings.schema.parse({ language: "es" })), { language: "es" });
  assert.deepEqual(plain(displaySettings.schema.parse({ language: "ko" })), { language: "ko" });
  assert.deepEqual(plain(displaySettings.schema.parse({ language: "zh-TW" })), { language: "zh-TW" });
  assert.deepEqual(plain(questionSettings.schema.parse({})), { mode: "work-around" });
  assert.equal(displaySettings.schema.safeParse({ language: "fr" }).success, false);
  assert.deepEqual(plain(questionSettings.schema.parse({ mode: "stop", language: "zh-CN" })), { mode: "stop" });
});

test("catalogs cover statuses, modes and note kinds while preserving authored interpolation", () => {
  const { messagesFor } = clientHarness(directory).load("client/i18n.ts");
  const en = messagesFor("en");
  const es = messagesFor("es");
  const ko = messagesFor("ko");
  const zh = messagesFor("zh-CN");
  const zhTW = messagesFor("zh-TW");
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
  assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort());
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  assert.deepEqual(Object.keys(en.status), Object.keys(ko.status));
  assert.deepEqual(Object.keys(en.status), Object.keys(zh.status));
  assert.deepEqual(Object.keys(en.questionModes), ["stop", "work-around", "keep-building"]);
  assert.deepEqual(Object.keys(en.noteKinds), Object.keys(ko.noteKinds));
  assert.deepEqual(Object.keys(en.noteKinds), Object.keys(zh.noteKinds));
  assert.deepEqual(Object.keys(en.status), Object.keys(es.status));
  assert.deepEqual(Object.keys(en.questionModes), Object.keys(es.questionModes));
  assert.deepEqual(Object.keys(en.noteKinds), Object.keys(es.noteKinds));
  assert.deepEqual(Object.keys(en.toolRow), Object.keys(es.toolRow));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zhTW).sort());
  assert.deepEqual(Object.keys(en.status), Object.keys(zhTW.status));
  assert.deepEqual(Object.keys(en.questionModes), Object.keys(zhTW.questionModes));
  assert.deepEqual(Object.keys(en.noteKinds), Object.keys(zhTW.noteKinds));
  assert.deepEqual(Object.keys(en.toolRow), Object.keys(zhTW.toolRow));
  assert.deepEqual(Object.keys(en.whenWorkingChoices), Object.keys(zhTW.whenWorkingChoices));
  assert.deepEqual([0, 1, 2].map(en.questionCount), ["0 questions", "1 question", "2 questions"]);
  assert.deepEqual([0, 1, 2].map(es.questionCount), ["0 preguntas", "1 pregunta", "2 preguntas"]);
  assert.deepEqual([0, 1, 2].map(ko.questionCount), ["질문 0개", "질문 1개", "질문 2개"]);
  assert.deepEqual([0, 1, 2].map(zh.questionCount), ["0 个问题", "1 个问题", "2 个问题"]);
  assert.deepEqual([0, 1, 2].map(zhTW.questionCount), ["0 個問題", "1 個問題", "2 個問題"]);
  assert.deepEqual([1, 2].map(zhTW.hasDeliverables), ["有 1 份交付成果", "有 2 份交付成果"]);
  assert.deepEqual([1, 2].map(zhTW.questionsWaiting), ["1 個問題等你回答", "2 個問題等你回答"]);
  const authored = "API ${x} <b>Quoted</b> /tmp/My File.md";
  for (const m of [en, es, ko, zh, zhTW]) {
    assert.ok(m.openItem(authored).includes(authored));
    assert.ok(m.copyItemPath(authored).includes(authored));
    assert.ok(m.stageLabel(authored).includes(authored));
    assert.ok(m.headlineDone(1, 2, authored).toLowerCase().includes(authored.toLowerCase()));
    assert.ok(m.itemHeading(authored).startsWith(authored));
  }
  assert.equal(es.itemHeading("API Task"), "API Task");
  assert.equal(ko.itemHeading("Ticket"), "Ticket");
  assert.equal(zh.itemHeading("Ticket"), "Ticket");
  assert.equal(zhTW.itemHeading("Ticket"), "Ticket");
});

test("client duration boundaries localize while shared CLI formatters remain English", () => {
  const h = clientHarness(directory);
  const { formatClientMinutes, formatClientWorkDone, formatClientAgo } = h.load("client/i18n.ts");
  const { formatMinutes, formatWorkDone } = h.load("shared/format.ts");
  const cases: Array<[number, string, string, string]> = [
    [-1, "<1m", "1분 미만", "<1 分钟"],
    [0, "<1m", "1분 미만", "<1 分钟"],
    [0.99, "<1m", "1분 미만", "<1 分钟"],
    [1, "1m", "1분", "1 分钟"],
    [59.9, "59m", "59분", "59 分钟"],
    [60, "1h", "1시간", "1 小时"],
    [61, "1h 1m", "1시간 1분", "1 小时 1 分钟"],
    [120, "2h", "2시간", "2 小时"],
  ];
  for (const [minutes, en, ko, zh] of cases) {
    assert.equal(formatClientMinutes("en", minutes), en);
    assert.equal(formatClientMinutes("ko", minutes), ko);
    assert.equal(formatClientMinutes("zh-CN", minutes), zh);
    assert.equal(formatMinutes(minutes), en);
  }
  assert.equal(formatClientWorkDone("ko", 0, 90), "0분 / 1시간 30분");
  assert.equal(formatClientWorkDone("ko", 30, 90, 62), "1시간 2분");
  assert.equal(formatClientMinutes("es", 0.99), "<1 min");
  assert.equal(formatClientWorkDone("es", 0, 90), "0 min de 1 h 30 min");
  assert.equal(formatClientWorkDone("es", 30, 90, 62), "1 h 2 min");
  assert.equal(formatClientWorkDone("zh-CN", 0, 90), "0 分钟 / 1 小时 30 分钟");
  assert.equal(formatClientWorkDone("zh-CN", 30, 90, 62), "1 小时 2 分钟");
  assert.equal(formatClientMinutes("zh-TW", 0.99), "<1 分鐘");
  assert.equal(formatClientMinutes("zh-TW", 60), "1 小時");
  assert.equal(formatClientMinutes("zh-TW", 61), "1 小時 1 分鐘");
  assert.equal(formatClientWorkDone("zh-TW", 0, 90), "0 分鐘 / 1 小時 30 分鐘");
  assert.equal(formatClientWorkDone("zh-TW", 30, 90, 62), "1 小時 2 分鐘");
  assert.equal(formatWorkDone(0, 90), "0m of 1h 30m");
  const now = Date.parse("2026-10-21T12:00:00Z");
  assert.equal(formatClientAgo("es", new Date(now - 60_000).toISOString(), now), "hace 1 min");
  assert.equal(formatClientAgo("ko", new Date(now - 59_999).toISOString(), now), "방금");
  assert.equal(formatClientAgo("ko", new Date(now - 60_000).toISOString(), now), "1분 전");
  assert.equal(formatClientAgo("zh-CN", new Date(now - 59_999).toISOString(), now), "刚刚");
  assert.equal(formatClientAgo("zh-CN", new Date(now - 60_000).toISOString(), now), "1 分钟前");
  assert.equal(formatClientAgo("zh-TW", new Date(now - 59_999).toISOString(), now), "剛剛");
  assert.equal(formatClientAgo("zh-TW", new Date(now - 60_000).toISOString(), now), "1 分鐘前");
  assert.equal(formatClientAgo("en", new Date(now - 60_000).toISOString(), now), "1m ago");
});

test("clock formatting uses explicit locales and local calendar-day boundaries", () => {
  const { formatClientClock, formatClientTimeOfDay } = clientHarness(directory).load("client/i18n.ts");
  const at = new Date(2026, 9, 21, 13, 8);
  for (const locale of ["en", "es", "ko", "zh-CN", "zh-TW"]) {
    const full = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at);
    const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(at);
    assert.equal(formatClientClock(locale, at.toISOString()), full);
    assert.equal(formatClientTimeOfDay(locale, at.toISOString(), new Date(2026, 9, 21, 23, 59).getTime()), time);
    assert.equal(formatClientTimeOfDay(locale, at.toISOString(), new Date(2026, 9, 22).getTime()), full);
    assert.equal(formatClientTimeOfDay(locale, at.toISOString(), new Date(2027, 9, 21).getTime()), full);
  }
});

test("a job's reported percent and ETA read in the viewer's language, relative to now", () => {
  const { formatClientPercent, formatClientEta } = clientHarness(directory).load("client/i18n.ts");
  assert.equal(formatClientPercent("en", 71.4), "71.4%");
  assert.equal(formatClientPercent("en", 73), "73%");
  assert.equal(formatClientPercent("zh-CN", 73), "73%");
  assert.equal(formatClientPercent("zh-TW", 73), "73%");
  assert.equal(formatClientPercent("ko", 73), "73%");
  const now = new Date(2026, 9, 21, 15, 0).getTime();
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const around = (minutes: number, locale: string) => new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(at(minutes)));
  assert.deepEqual(plain(formatClientEta("en", at(70), now)), { left: "1h 10m left", around: `done around ${around(70, "en")}`, past: false });
  assert.deepEqual(plain(formatClientEta("zh-CN", at(16), now)), { left: "剩余 16 分钟", around: `预计 ${around(16, "zh-CN")} 完成`, past: false });
  assert.deepEqual(plain(formatClientEta("zh-TW", at(16), now)), { left: "還剩 16 分鐘", around: `預計在 ${around(16, "zh-TW")} 左右完成`, past: false });
  assert.deepEqual(plain(formatClientEta("ko", at(16), now)), { left: "16분 남음", around: `${around(16, "ko")}쯤 완료 예정`, past: false });
  assert.deepEqual(plain(formatClientEta("es", at(1), now)), { left: "1 min para terminar", around: `Fin previsto: ${around(1, "es")} aprox.`, past: false });
  assert.deepEqual(plain(formatClientEta("zh-TW", at(-3), now)), {
    left: "已超過預計時間 3 分鐘",
    around: `預計在 ${around(-3, "zh-TW")} 左右完成`,
    past: true,
  });
  assert.deepEqual(plain(formatClientEta("ko", at(-3), now)), { left: "예정보다 3분 지남", around: `${around(-3, "ko")}쯤 완료 예정`, past: true });
  assert.equal(formatClientEta("en", at(0.5), now).left, "due now");
  assert.deepEqual(plain(formatClientEta("en", at(-3), now)), { left: "due 3m ago", around: `done around ${around(-3, "en")}`, past: true });
});

function ticket(status: Ticket["status"]): Ticket {
  return {
    id: "T01",
    title: "Authored title",
    estimateMin: 10,
    status,
    agentIds: [],
    statusSince: "2026-10-21T00:00:00Z",
    history: [],
  };
}

test("headlines derive from structured counts while preserving server copy and custom item labels", () => {
  const h = clientHarness(directory);
  const { clientHeadline } = h.load("client/i18n.ts");
  const { EMPTY_DASHBOARD } = h.load("shared/dashboard.ts");
  const dashboard: Dashboard = {
    ...EMPTY_DASHBOARD,
    run: { title: "Authored run", startedAt: "2026-10-21T00:00:00Z", itemLabel: "API Task" },
    tickets: [ticket("done"), ticket("working"), ticket("skipped")],
    headline: [{ text: "Server copy", tone: "normal" }],
    questions: {
      open: [{ id: "Q1", title: "Choice", question: "Question?", options: [], recommended: "A", state: "waiting", files: [], askedAt: "2026-10-21T00:00:00Z" }],
      answered: [],
    },
    stuck: [{ kind: "manual", key: "manual:S1", id: "S1", title: "Authored blocker", reason: "Authored reason", since: "2026-10-21T00:00:00Z" }],
  };
  assert.deepEqual(plain(clientHeadline("en", dashboard)), [
    { text: "1 of 2 api tasks done", tone: "normal" },
    { text: "1 question waiting for you", tone: "normal" },
    { text: "1 stuck", tone: "danger" },
  ]);
  assert.deepEqual(plain(clientHeadline("ko", dashboard)), [
    { text: "API Task 1/2 완료", tone: "normal" },
    { text: "질문 1개 대기 중", tone: "normal" },
    { text: "막힘 1건", tone: "danger" },
  ]);
  assert.deepEqual(plain(clientHeadline("zh-CN", dashboard)), [
    { text: "API Task 已完成 1/2", tone: "normal" },
    { text: "1 个问题等待你的回答", tone: "normal" },
    { text: "1 项卡住", tone: "danger" },
  ]);
  assert.equal(dashboard.headline[0].text, "Server copy");
});

test("timeline descriptors preserve English labels and distinguish Added from later not-started steps", () => {
  const h = clientHarness(directory);
  const { ticketTimeline } = h.load("shared/ticket-story.ts");
  const { timelineLabel, messagesFor } = h.load("client/i18n.ts");
  const steps: TimelineStep[] = ticketTimeline(
    {
      history: [
        { at: "2026-10-21T00:00:00Z", status: "not_started" },
        { at: "2026-10-21T00:01:00Z", status: "working", stage: "Authored stage" },
        { at: "2026-10-21T00:02:00Z", status: "not_started" },
        { at: "2026-10-21T00:03:00Z", status: "done" },
      ],
    },
    Date.parse("2026-10-21T00:04:00Z"),
  );
  assert.deepEqual(plain(steps.map((step) => timelineLabel(messagesFor("en"), step.label))), ["Added", "Authored stage stage", "Back to not started", "Done"]);
  assert.deepEqual(plain(steps.map((step) => timelineLabel(messagesFor("ko"), step.label))), ["추가됨", "Authored stage 단계", "시작 전으로 되돌림", "완료"]);
  assert.deepEqual(plain(steps.map((step) => timelineLabel(messagesFor("zh-CN"), step.label))), ["已添加", "Authored stage 阶段", "恢复为未开始", "已完成"]);
});

function languageHarness() {
  let preference: ProgressLocale = "en";
  let status = "ready";
  let current: unknown;
  const effects: Array<() => void> = [];
  const cleanups: Array<() => void> = [];
  const definitions: string[] = [];
  const h = clientHarness(directory, {
    react: {
      ...React,
      useContext: () => current,
      useEffect: (effect: () => void) => effects.push(effect),
      useSyncExternalStore: (subscribe: (listener: () => void) => () => void, snapshot: () => unknown) => {
        cleanups.push(subscribe(() => {}));
        return snapshot();
      },
    },
    "@getpaseo/plugin/client": {
      useSettings: (definition: { id: string }) => {
        definitions.push(definition.id);
        return status === "ready" ? { status, values: { language: preference }, revision: "r1" } : { status, error: "Raw host error" };
      },
    },
  });
  function renderProvider() {
    const rendered = h.load("client/language.tsx").ProgressLanguageProvider({ children: null });
    current = rendered.props.value;
    return rendered.props.value;
  }
  return {
    h,
    effects,
    cleanups,
    definitions,
    renderProvider,
    setLanguage(value: ProgressLocale) {
      preference = value;
      renderProvider();
    },
    setStatus(value: string) {
      status = value;
      return renderProvider();
    },
  };
}

test("pending and failed settings reads leave content usable, and a saved override updates the provider", () => {
  const h = languageHarness();
  for (const status of ["loading", "error", "invalid"]) {
    const language = h.setStatus(status);
    assert.ok(language.messages.questions);
    assert.equal(language.settings.status, status);
  }
  h.setStatus("ready");
  h.setLanguage("ko");
  assert.equal(h.renderProvider().messages.questions, "질문");
  h.setLanguage("zh-CN");
  assert.equal(h.renderProvider().messages.questions, "问题");
  h.setLanguage("zh-TW");
  assert.equal(h.renderProvider().messages.questions, "問題");
  assert.ok(h.definitions.every((id) => id === "display"));
});

test("pill icons update same-mode titles and labels without extra polls and ignore late effects after cleanup", async () => {
  for (const attention of [true, false]) {
    const { h, effects, cleanups, setLanguage } = languageHarness();
    h.responses["progress.attention"] = {
      configured: true,
      questions: attention ? 2 : 0,
      stuck: attention ? 1 : 0,
      run: "ticketsLeft",
    };
    const stop = h.load("client/pills.tsx").contributePills(h.client);
    h.agents.bootstrap([{ agent: { id: "a", workspaceId: "w" } }]);
    h.workspaces.bootstrap([{ id: "w", workspaceDirectory: "/w", projectRootPath: "/w" }]);
    await h.flush();
    const [pill] = h.registrations;
    assert.equal(pill.button.title, attention ? "Progress needs you" : "Open Progress");
    assert.equal(pill.button.label, attention ? "2Q · 1 stuck" : "Progress");
    const timers = h.timers.size;
    const renderIcon = () => {
      const icon = pill.button.icon({ workspaceId: "w", size: 12, color: "gray", theme: { colors: {} } });
      const child = icon.props.children;
      child.type(child.props);
    };
    setLanguage("ko");
    renderIcon();
    effects.shift()?.();
    assert.equal(pill.button.title, attention ? "Progress 확인 필요" : "Progress 열기");
    assert.equal(pill.button.label, attention ? "질문 2 · 막힘 1건" : "Progress");
    setLanguage("zh-CN");
    renderIcon();
    effects.shift()?.();
    assert.equal(pill.button.title, attention ? "Progress 需要你处理" : "打开 Progress");
    assert.equal(pill.button.label, attention ? "2 问 · 1 项卡住" : "Progress");
    assert.equal(h.registrations.length, 1);
    assert.equal(pill.removed, false);
    assert.equal(h.timers.size, timers);
    setLanguage("en");
    renderIcon();
    effects.shift()?.();
    assert.equal(pill.button.title, attention ? "Progress needs you" : "Open Progress");
    assert.equal(pill.button.label, attention ? "2Q · 1 stuck" : "Progress");
    setLanguage("zh-CN");
    renderIcon();
    const updates = pill.updates;
    stop();
    effects.shift()?.();
    assert.equal(pill.updates, updates);
    for (const cleanup of cleanups) cleanup();
    assert.equal(h.timers.size, 0);
    assert.equal(h.agents.listenerCount, 0);
    assert.equal(h.workspaces.listenerCount, 0);
  }
});
