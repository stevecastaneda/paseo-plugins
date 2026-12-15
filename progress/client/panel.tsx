import { type PluginWorkspacePanelProps, useWorkspace } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { DeliverablesList } from "./deliverables";
import { LauncherBanner, SkillBanner, useToolsState } from "./launcher";
import { WhatsNewBanner } from "./whats-new";
import { HistoryRow } from "./history";
import { AnsweredQuestionsList, QuestionsSection } from "./questions";
import { StillDot, WorkingIcon } from "./spinner";
import { IconSwap, PressScale, Presence, StaggerRoot, nativeDriver } from "./motion";
import { SectionTitle } from "./section-title";
import { raised } from "./surfaces";
import { unbroken, When } from "./when";
import { ReportedProgressLine } from "./reported-progress";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Platform, ScrollView, Text, View } from "react-native";
import {
  finishedToFold,
  isFinished,
  shortTitle,
  livenessOf,
  anyAgentRunning,
  segmentMoves,
  statusLineState,
  ticketLiveness,
  workingAgentIds,
  type Activity,
  type Dashboard,
  type FileIssue,
  type Liveness,
  type ProgressSegment,
  type StuckItem,
  type Ticket,
} from "../shared/dashboard";
import type { TicketStatus } from "../shared/events";
import { minutesSince } from "../shared/format";
import { clientHeadline, formatClientMinutes, formatClientWorkDone } from "./i18n";
import { useDashboard } from "./dashboard-query";
import { TicketDialogs } from "./ticket-dialog";
import { useRunningAgentIds } from "./agents-running";
import { PressableRow } from "./row";
import { TabStrip } from "./tabs";
import { ShowMoreRow, usePaged } from "./show-more";
import { usePanelOnScreen } from "./panel-visibility";
import { NARROW_MAX, NarrowProvider, useNarrow } from "./narrow";
import { errorText } from "./errors";
import { useProgressLanguage } from "./language";

type Colors = PluginWorkspacePanelProps["theme"]["colors"];

const mono = () => (Platform.OS === "ios" ? "Menlo" : "monospace");

type PanelProps = PluginWorkspacePanelProps & { openSettings(): void };

export function ProgressPanel(props: PanelProps) {
  return <WorkspaceProgress key={`${props.host.id}:${props.workspaceId}`} {...props} />;
}

function WorkspaceProgress({ theme, workspaceId, host, layout, navigation, openSettings }: PanelProps) {
  const { messages: m } = useProgressLanguage();
  const colors = theme.colors;
  const directory = useWorkspace(workspaceId, (workspace) => workspace.directory);
  // Paseo marks the workspace running while any of its agents is. Since 0.11 a Claude
  // agent waiting on background subagents counts as idle, so those subagents record
  // progress themselves (see the skill).
  const agentRunning = useWorkspace(workspaceId, (workspace) => workspace.status === "running") ?? false;
  const { onScreen, reportWidth } = usePanelOnScreen(workspaceId);
  const query = useDashboard(host.id, workspaceId, directory, onScreen);
  const result = query.data ?? null;
  const [narrow, setNarrow] = useState(false);

  return (
    <NarrowProvider value={narrow}>
      <ScrollView
        onLayout={(event) => {
          const { width } = event.nativeEvent.layout;
          setNarrow(width <= NARROW_MAX);
          reportWidth(width);
        }}
        style={{ flex: 1, backgroundColor: colors.surface0 }}
        contentContainerStyle={{ paddingBottom: 16 }}
      >
        {query.isPending ? <ActivityIndicator color={colors.foregroundMuted} accessibilityLabel={m.loadingProgress} style={{ padding: 12 }} /> : null}
        {query.error ? (
          <Text accessibilityRole="alert" selectable style={{ color: colors.statusDanger, fontSize: 12, lineHeight: 18, padding: 12 }}>
            {m.readProgressError(errorText(query.error, m.unknownError))}
          </Text>
        ) : null}
        <WhatsNewBanner colors={colors} host={host} />
        <LauncherBanner colors={colors} host={host} />
        <SkillBanner colors={colors} host={host} />
        {/* Fades in like the dashboard's sections instead of popping in after the spinner. */}
        <Presence show={Boolean(result && !result.configured)}>
          {result && !result.configured ? <EmptyState colors={colors} hostId={host.id} file={result.file} openSettings={openSettings} /> : null}
        </Presence>
        {/* Keyed by run: a new run starts with fresh tabs, pages and dialogs. */}
        {result?.configured ? (
          <DashboardView
            key={result.dashboard.run?.startedAt ?? "none"}
            colors={colors}
            openSettings={openSettings}
            dashboard={result.dashboard}
            agentRunning={agentRunning}
            compact={layout.compact}
            workspaceId={workspaceId}
            workspaceDirectory={result.root}
            file={result.file}
            navigation={navigation}
          />
        ) : null}
        {result?.inRepo && directory ? <HistoryRow colors={colors} workspaceId={workspaceId} directory={directory} savedTo={result.savedTo} /> : null}
      </ScrollView>
    </NarrowProvider>
  );
}

// Optical: the 24px button centers on a 20 to 21px title line.
function SettingsButton({ colors, onPress }: { colors: Colors; onPress(): void }) {
  const { messages: m } = useProgressLanguage();
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={m.openSettings}
      hitSlop={6}
      outerStyle={{ marginVertical: -2 }}
      onPress={onPress}
      style={({ pressed, hovered }) => ({ padding: 4, borderRadius: 4, backgroundColor: pressed ? colors.border : hovered ? colors.surface1 : "transparent" })}
    >
      <Icon name="Settings" size={16} color={colors.foregroundMuted} />
    </PressScale>
  );
}

function EmptyState({ colors, hostId, file, openSettings }: { colors: Colors; hostId: string; file: string; openSettings(): void }) {
  const { messages: m } = useProgressLanguage();
  const tools = useToolsState(hostId);
  return (
    <View style={{ padding: 12, paddingTop: 20, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name="ListChecks" size={18} color={colors.foregroundMuted} />
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 14, lineHeight: 20, fontWeight: "500" }}>
          {m.noProgress}
        </Text>
        <View style={{ flex: 1 }} />
        <SettingsButton colors={colors} onPress={openSettings} />
      </View>
      {tools === "on" ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{m.emptyIntroTools}</Text>
      ) : (
        <>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
            {m.emptyIntro[0]}
            <Text style={{ color: colors.foreground }}>paseo-progress</Text>
            {m.emptyIntro[1]}
          </Text>
          <View style={{ backgroundColor: colors.surface1, borderRadius: 6, padding: 10 }}>
            <Text selectable style={{ color: colors.foreground, fontFamily: mono(), fontSize: 12, lineHeight: 18 }}>
              {`paseo-progress start "Build the export feature"\npaseo-progress ticket add "Ticket 01: Export button" --estimate 60`}
            </Text>
          </View>
        </>
      )}
      {/* The other way to start, next to the command it replaces. */}
      {tools === "off" ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
          <Text style={{ color: colors.foreground, fontWeight: "600" }}>{m.toolsNote[0]}</Text> {m.toolsNote[1]}
        </Text>
      ) : null}
      {/* So people know nothing lands in the repo. */}
      <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
        {m.savedOutside[0]}
        <Text selectable style={{ color: colors.foreground }}>
          {file}
        </Text>
        {m.savedOutside[1]}
      </Text>
    </View>
  );
}

// A 12px icon hung beside 12/18 text. Top-aligned with an optical nudge so the
// icon stays on the first line when the text wraps.
function StatusLine({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      <View style={{ paddingTop: 3 }}>{icon}</View>
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </View>
  );
}

// Re-renders on an interval so "11m ago" keeps counting between polls.
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const WIDE_MIN = 760;

function DashboardView({
  colors,
  dashboard,
  agentRunning,
  compact,
  workspaceId,
  workspaceDirectory,
  file,
  navigation,
  openSettings,
}: {
  openSettings(): void;
  colors: Colors;
  dashboard: Dashboard;
  agentRunning: boolean;
  compact: boolean;
  workspaceId: string;
  workspaceDirectory: string;
  file: string;
  navigation: PluginWorkspacePanelProps["navigation"];
}) {
  const { messages: m, locale } = useProgressLanguage();
  const headline = clientHeadline(locale, dashboard);
  const now = useNow(15_000);
  const hasHistory = dashboard.activity.length + dashboard.questions.answered.length + dashboard.deliverables.length > 0;
  // Tickets go by the workspace, and each also moves while one of its own agents
  // runs (see TicketRow). The run moves while either does, so a lead waiting on
  // helpers in other worktrees doesn't read as paused or stale.
  const runningAgents = useRunningAgentIds();
  const ticketsLiveness = livenessOf(dashboard, agentRunning);
  const liveness = livenessOf(dashboard, agentRunning || anyAgentRunning(workingAgentIds(dashboard.tickets), runningAgents));
  const statusLine = statusLineState(dashboard, liveness);
  // Two columns when opened as a wide tab; one in the narrow Explorer pane.
  const [wide, setWide] = useState(false);
  const attachmentContext = { workspaceId, workspaceDirectory, navigation };
  const [openTicket, setOpenTicket] = useState<string | null>(null);
  return (
    <StaggerRoot>
      <Presence show order={0}>
        <View style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10, gap: 4, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <Text accessibilityRole="header" style={{ flex: 1, color: colors.foreground, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>
              {dashboard.run?.title ?? "Progress"}
            </Text>
            <SettingsButton colors={colors} onPress={openSettings} />
          </View>
          {dashboard.run?.subtitle ? <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{dashboard.run.subtitle}</Text> : null}
          {headline.length ? (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
              {headline.map((part, index) => (
                <Text key={part.text} style={part.tone === "danger" ? { color: colors.statusDanger } : undefined}>
                  {index ? m.listSeparator : ""}
                  {part.text}
                </Text>
              ))}
            </Text>
          ) : null}
          {dashboard.run?.finished || dashboard.ticker ? (
            <StatusLine
              icon={
                <IconSwap swapKey={statusLine} size={12}>
                  {statusLine === "finished" || statusLine === "settled" ? (
                    <Icon name="CircleCheck" size={12} color={colors.statusSuccess} />
                  ) : (
                    <WorkingIcon liveness={statusLine} accent={colors.accent} warning={colors.statusWarning} />
                  )}
                </IconSwap>
              }
            >
              {dashboard.run?.finished ? (
                <>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
                    <Text style={{ color: colors.statusSuccess, fontWeight: "600" }}>{m.finished}</Text>{" "}
                    <When colors={colors} iso={dashboard.run.finished.at} now={now} />
                  </Text>
                  <Text style={{ color: colors.foreground, fontSize: 12, lineHeight: 18 }}>{dashboard.run.finished.outcome}</Text>
                </>
              ) : (
                <Text accessibilityLiveRegion="polite" style={{ color: colors.foreground, fontSize: 12, lineHeight: 18 }}>
                  {dashboard.ticker!.text}
                </Text>
              )}
            </StatusLine>
          ) : null}
          {/* A finished run takes no more updates, so its finish time already says this. */}
          {dashboard.updatedAt && !dashboard.run?.finished ? (
            <StatusLine icon={<Icon name="Clock" size={12} color={colors.foregroundMuted} />}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
                {m.lastUpdated}
                <When colors={colors} iso={dashboard.updatedAt} now={now} />
              </Text>
            </StatusLine>
          ) : null}
        </View>
      </Presence>
      <Presence show={Boolean(liveness === "stalled" && dashboard.updatedAt)} order={1}>
        {liveness === "stalled" && dashboard.updatedAt ? (
          <View
            accessibilityRole="alert"
            style={{
              flexDirection: "row",
              gap: 8,
              margin: 12,
              marginBottom: 0,
              padding: 10,
              borderWidth: 1,
              borderColor: colors.statusWarning,
              borderRadius: 6,
            }}
          >
            {/* Optical: centers the 14px icon on the first 18px line. */}
            <View style={{ paddingTop: 2 }}>
              <Icon name="TriangleAlert" size={14} color={colors.statusWarning} />
            </View>
            <Text style={{ flex: 1, color: colors.statusWarning, fontSize: 12, lineHeight: 18 }}>
              {m.staleWarning(unbroken(formatClientMinutes(locale, minutesSince(dashboard.updatedAt, now))))}
            </Text>
          </View>
        ) : null}
      </Presence>
      <Presence show={Boolean(dashboard.issues.length)} order={1}>
        {dashboard.issues.length ? <IssuesNotice colors={colors} issues={dashboard.issues} file={file} /> : null}
      </Presence>
      <Presence show={Boolean(dashboard.progress.totalMin > 0)} order={2}>
        {dashboard.progress.totalMin > 0 ? (
          <ProgressBar colors={colors} progress={dashboard.progress} tickets={dashboard.tickets} runningAgents={runningAgents} liveness={ticketsLiveness} />
        ) : null}
      </Presence>
      <View
        onLayout={(event) => setWide(event.nativeEvent.layout.width >= WIDE_MIN)}
        style={{ flexDirection: wide ? "row" : "column", alignItems: "flex-start" }}
      >
        <View style={{ flex: wide ? 3 : undefined, alignSelf: "stretch", minWidth: 0 }}>
          <Presence show={dashboard.questions.open.length > 0} order={3}>
            {dashboard.questions.open.length ? (
              <QuestionsSection
                colors={colors}
                questions={dashboard.questions.open}
                answered={dashboard.questions.answered}
                now={now}
                context={attachmentContext}
              />
            ) : null}
          </Presence>
          <Presence show={Boolean(dashboard.stuck.length)} order={3}>
            {dashboard.stuck.length ? <StuckSection colors={colors} items={dashboard.stuck} now={now} /> : null}
          </Presence>
          <Presence show order={4}>
            <Card colors={colors} icon="ListChecks" title={m.itemHeading(dashboard.run?.itemLabel ?? "Ticket")}>
              {dashboard.tickets.length === 0 ? (
                <Text
                  style={{
                    color: colors.foregroundMuted,
                    fontSize: 12,
                    lineHeight: 18,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderTopWidth: 1,
                    borderTopColor: colors.border,
                  }}
                >
                  {m.noItems(dashboard.run?.itemLabel ?? "Ticket")}
                </Text>
              ) : (
                <TicketList
                  colors={colors}
                  dashboard={dashboard}
                  liveness={ticketsLiveness}
                  runningAgents={runningAgents}
                  now={now}
                  workspaceId={workspaceId}
                  onOpen={setOpenTicket}
                />
              )}
              <TicketDialogs
                colors={colors}
                dashboard={dashboard}
                openId={openTicket}
                setOpenId={setOpenTicket}
                now={now}
                liveness={ticketsLiveness}
                compact={compact}
                context={attachmentContext}
              />
            </Card>
          </Presence>
        </View>
        <View style={{ flex: wide ? 2 : undefined, alignSelf: "stretch", minWidth: 0 }}>
          <Presence show={hasHistory} order={5}>
            {hasHistory ? (
              <HistoryCard
                colors={colors}
                workspaceId={workspaceId}
                tabs={[
                  {
                    id: "activity",
                    label: m.activity,
                    icon: "Activity",
                    count: dashboard.activity.length,
                    empty: m.noActivity,
                    content: <ActivityList colors={colors} activity={dashboard.activity} now={now} />,
                  },
                  {
                    id: "answered",
                    label: m.answered,
                    icon: "CircleCheck",
                    count: dashboard.questions.answered.length,
                    empty: m.noAnswers,
                    content: <AnsweredQuestionsList colors={colors} questions={dashboard.questions.answered} now={now} context={attachmentContext} />,
                  },
                  {
                    id: "deliverables",
                    label: m.deliverables,
                    icon: "Package",
                    count: dashboard.deliverables.length,
                    empty: m.noDeliverables,
                    content: (
                      <DeliverablesList
                        colors={colors}
                        deliverables={dashboard.deliverables}
                        now={now}
                        workspaceId={workspaceId}
                        workspaceDirectory={workspaceDirectory}
                        navigation={navigation}
                      />
                    ),
                  },
                ]}
              />
            ) : null}
          </Presence>
        </View>
      </View>
    </StaggerRoot>
  );
}

type HistoryTab = "activity" | "answered" | "deliverables";
type HistoryTabEntry = { id: HistoryTab; label: string; icon: string; count: number; empty: string; content: React.ReactNode };
// Below this width the tab icons drop, so all three labels fit in the Explorer pane.
const TAB_ICONS_MIN = 370;

// The tab chosen per workspace, kept for the app session so reopening the
// panel shows the same one.
const historyTabs = new Map<string, HistoryTab>();

// Activity, answered questions and deliverables share one card: they're rarely wanted at once.
function HistoryCard({ colors, workspaceId, tabs }: { colors: Colors; workspaceId: string; tabs: HistoryTabEntry[] }) {
  const [tab, setTab] = useState<HistoryTab>(() => historyTabs.get(workspaceId) ?? "activity");
  const [showIcons, setShowIcons] = useState(true);
  const narrow = useNarrow();
  const choose = (next: HistoryTab) => {
    historyTabs.set(workspaceId, next);
    setTab(next);
  };
  const current = tabs.find((entry) => entry.id === tab) ?? tabs[0];
  return (
    <View
      onLayout={(event) => setShowIcons(event.nativeEvent.layout.width >= TAB_ICONS_MIN)}
      style={{ margin: 12, marginBottom: 0, ...raised(colors), borderRadius: 6, overflow: "hidden" }}
    >
      <TabStrip
        colors={colors}
        narrow={narrow}
        tabs={tabs.map((entry) => ({ ...entry, icon: showIcons ? entry.icon : null }))}
        selected={current.id}
        onSelect={choose}
        style={{ paddingHorizontal: narrow ? 8 : 10 }}
      />
      {current.count === 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18, paddingHorizontal: 10, paddingVertical: 8 }}>{current.empty}</Text>
      ) : (
        current.content
      )}
    </View>
  );
}

// Newest first, 10 at a time (see usePaged).
function ActivityList({ colors, activity, now }: { colors: Colors; activity: Activity[]; now: number }) {
  const paged = usePaged(activity);
  return (
    <View>
      {paged.shown.map((entry, index) => (
        <View key={entry.id} style={{ paddingHorizontal: 10, paddingVertical: 8, gap: 1, borderTopWidth: index ? 1 : 0, borderTopColor: colors.border }}>
          {/* Muted: a log to glance at, not something to act on. */}
          <Text selectable style={{ color: colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
            {entry.text}
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 11, lineHeight: 16, opacity: 0.8 }}>
            <When colors={colors} iso={entry.at} now={now} />
          </Text>
        </View>
      ))}
      <ShowMoreRow colors={colors} total={activity.length} paged={paged} />
    </View>
  );
}

// Small and non-blocking: the rest of the dashboard still renders.
function IssuesNotice({ colors, issues, file }: { colors: Colors; issues: FileIssue[]; file: string }) {
  const { messages: m } = useProgressLanguage();
  const shown = issues.slice(0, 5);
  return (
    <View style={{ flexDirection: "row", gap: 8, margin: 12, marginBottom: 0, padding: 8, borderRadius: 6, backgroundColor: colors.surface1 }}>
      <View style={{ paddingTop: 1.5 }}>
        <Icon name="FileWarning" size={14} color={colors.statusWarning} />
      </View>
      <Text selectable style={{ flex: 1, color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
        {m.skippedLines(issues.length, file)}
        {m.issueList(
          shown.map((issue) => m.issueLine(issue.line, issue.reason)),
          issues.length - shown.length,
        )}
      </Text>
    </View>
  );
}

function Card({ colors, icon, title, children }: { colors: Colors; icon: string; title: string; children: React.ReactNode }) {
  return (
    <View style={{ margin: 12, marginBottom: 0, ...raised(colors), borderRadius: 6, overflow: "hidden" }}>
      <SectionTitle colors={colors} icon={icon} title={title} />
      {children}
    </View>
  );
}

function ProgressBar({
  colors,
  progress,
  tickets,
  runningAgents,
  liveness,
}: {
  colors: Colors;
  progress: Dashboard["progress"];
  tickets: Ticket[];
  runningAgents: ReadonlySet<string>;
  liveness: Liveness;
}) {
  const { messages: m, locale } = useProgressLanguage();
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const narrow = useNarrow();
  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 12, gap: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
          <Text style={{ color: colors.foreground, fontWeight: "600" }}>{progress.percent}%</Text> {narrow ? m.workDoneShort : m.workDoneLong}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
          {formatClientWorkDone(locale, progress.doneMin, progress.totalMin, progress.tookMin)}
        </Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: progress.percent }}
        style={{ flexDirection: "row", gap: 2, height: 8, borderRadius: 4, overflow: "hidden" }}
      >
        {progress.segments.map((segment) => (
          <Segment
            key={segment.id}
            colors={colors}
            segment={segment}
            liveness={ticketLiveness(liveness, anyAgentRunning(byId.get(segment.id)?.agentIds, runningAgents))}
          />
        ))}
      </View>
    </View>
  );
}

function Segment({ colors, segment, liveness }: { colors: Colors; segment: ProgressSegment; liveness: Liveness }) {
  const working = segment.status === "working";
  const color =
    segment.status === "done"
      ? colors.accent
      : working
        ? colors.accent
        : segment.status === "blocked" && !segment.waiting
          ? colors.statusDanger
          : colors.surface2;
  const rest = (flex: number) => (
    <View style={{ flex, backgroundColor: color, opacity: working ? 0.45 : 1, overflow: "hidden" }}>
      {segmentMoves(segment, liveness) ? <Shimmer /> : null}
    </View>
  );
  if (segment.reported === undefined) return rest(segment.estimateMin);
  // The share its job reports done fills solid from the start.
  return (
    <View style={{ flex: segment.estimateMin, flexDirection: "row" }}>
      <View style={{ width: `${segment.reported * 100}%`, backgroundColor: colors.accent }} />
      {rest(1)}
    </View>
  );
}

function Shimmer() {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, { toValue: 1, duration: 900, useNativeDriver: nativeDriver() }),
        Animated.timing(value, { toValue: 0, duration: 900, useNativeDriver: nativeDriver() }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [value]);
  return <Animated.View style={{ flex: 1, backgroundColor: "#ffffff", opacity: value.interpolate({ inputRange: [0, 1], outputRange: [0, 0.35] }) }} />;
}

const STUCK_ICON: Record<StuckItem["kind"], string> = { blocked: "Ban", overdue: "Hourglass", manual: "Flag" };

function StuckSection({ colors, items, now }: { colors: Colors; items: StuckItem[]; now: number }) {
  const { messages: m, locale } = useProgressLanguage();
  const narrow = useNarrow();
  return (
    <View style={{ margin: 12, marginBottom: 0, borderWidth: 1, borderColor: colors.statusDanger, borderRadius: 6, overflow: "hidden" }}>
      <SectionTitle
        colors={colors}
        icon="OctagonAlert"
        title={m.stuck}
        color={colors.statusDanger}
        style={{ borderBottomWidth: 1, borderBottomColor: colors.border }}
      />
      {items.map((item, index) => (
        <View
          key={item.key}
          style={{ flexDirection: "row", gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderTopWidth: index ? 1 : 0, borderTopColor: colors.border }}
        >
          {/* Optical: centers the 14px icon on the 18px title line. */}
          <View style={{ paddingTop: 2 }}>
            <Icon name={STUCK_ICON[item.kind]} size={14} color={colors.statusDanger} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 18 }}>{item.title}</Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
              {item.kind === "overdue" ? m.overdueUpdate(unbroken(formatClientMinutes(locale, item.estimateMin))) : null}
              {item.kind === "blocked" ? m.blockedSince(item.note, narrow) : null}
              {item.kind === "manual" ? `${item.ticketId ? `${item.reason}${m.sentenceBreak}` : ""}${m.flagged}` : null}
              <When colors={colors} iso={item.since} now={now} />
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

// Whether the finished tickets at the top are shown, per workspace, kept for
// the app session like the history tab.
const finishedShown = new Map<string, boolean>();

// Finished tickets fold into one row at the top, so the work still ahead is
// near the top without scrolling (see finishedToFold).
function TicketList({
  colors,
  dashboard,
  liveness,
  runningAgents,
  now,
  workspaceId,
  onOpen,
}: {
  colors: Colors;
  dashboard: Dashboard;
  liveness: Liveness;
  runningAgents: ReadonlySet<string>;
  now: number;
  workspaceId: string;
  onOpen(id: string): void;
}) {
  const [shown, setShown] = useState(() => finishedShown.get(workspaceId) ?? false);
  const toggle = () => {
    finishedShown.set(workspaceId, !shown);
    setShown(!shown);
  };
  const finished = finishedToFold(dashboard.tickets);
  const row = (ticket: Ticket) => (
    <TicketRow
      key={ticket.id}
      colors={colors}
      ticket={ticket}
      liveness={ticketLiveness(liveness, anyAgentRunning(ticket.agentIds, runningAgents))}
      now={now}
      onOpen={() => onOpen(ticket.id)}
      deliverables={dashboard.deliverables.filter((deliverable) => deliverable.ticketId === ticket.id).length}
    />
  );
  if (!finished.length) return <>{dashboard.tickets.map(row)}</>;
  return (
    <>
      <FinishedRow colors={colors} tickets={finished} shown={shown} onPress={toggle} />
      {shown ? finished.map(row) : null}
      {dashboard.tickets.filter((ticket) => !isFinished(ticket)).map(row)}
    </>
  );
}

// Sits on the ticket rows' columns: status icon, label, estimate, then the
// chevron, which points the way the list will move, like "Show 10 older".
function FinishedRow({ colors, tickets, shown, onPress }: { colors: Colors; tickets: Ticket[]; shown: boolean; onPress(): void }) {
  const { messages: m, locale } = useProgressLanguage();
  const done = tickets.filter((ticket) => ticket.status === "done").length;
  const skipped = tickets.length - done;
  const label = [done ? m.doneCount(done) : "", skipped ? m.skippedCount(skipped) : ""].filter(Boolean).join(m.listSeparator);
  const estimateMin = tickets.reduce((sum, ticket) => sum + (ticket.status === "done" ? ticket.estimateMin : 0), 0);
  const chevron = shown ? "ChevronUp" : "ChevronDown";
  const narrow = useNarrow();
  return (
    <PressableRow
      colors={colors}
      accessibilityRole="button"
      aria-expanded={shown}
      accessibilityLabel={m.toggleFinished(shown, label)}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      <View style={{ width: 16, paddingTop: 2, alignItems: "center" }}>
        <Icon name={done ? "Check" : "CircleSlash"} size={14} color={done ? colors.statusSuccess : colors.foregroundMuted} />
      </View>
      <Text style={{ flex: 1, minWidth: 0, color: colors.foregroundMuted, fontSize: 12, lineHeight: 18, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
        {label}
      </Text>
      {/* Narrow ticket rows drop their chevron, so this total would sit off their estimate column. */}
      {narrow ? null : (
        <>
          <View style={{ width: 12 }} />
          <Text
            style={{
              minWidth: 44,
              flexShrink: 0,
              textAlign: "right",
              color: colors.foregroundMuted,
              fontSize: 12,
              lineHeight: 18,
              fontVariant: ["tabular-nums"],
            }}
          >
            {estimateMin ? formatClientMinutes(locale, estimateMin) : ""}
          </Text>
        </>
      )}
      <View style={{ paddingTop: 2 }}>
        <IconSwap swapKey={chevron} size={14}>
          <Icon name={chevron} size={14} color={colors.foregroundMuted} />
        </IconSwap>
      </View>
    </PressableRow>
  );
}

// Press for the ticket's story. Hover and press only tint the row: it's a list, pressed often.
function TicketRow({
  colors,
  ticket,
  liveness,
  now,
  onOpen,
  deliverables,
}: {
  colors: Colors;
  ticket: Ticket;
  liveness: Liveness;
  now: number;
  onOpen(): void;
  deliverables: number;
}) {
  const { messages: m, locale } = useProgressLanguage();
  const muted = ticket.status === "skipped";
  const working = ticket.status === "working";
  // Narrow: tighter gaps and no chevron (the whole row still presses), so the title keeps its width.
  const narrow = useNarrow();
  return (
    <PressableRow
      colors={colors}
      onSurface1={working}
      transparentAtRest={!working}
      accessibilityRole="button"
      accessibilityLabel={m.details(ticket.id)}
      onPress={onOpen}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: narrow ? 6 : 10,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      {/* The icon is the only status mark on the row; the ticket dialog spells it out in a badge. */}
      <View
        accessible
        accessibilityLabel={ticket.waitingFor ? m.waiting : m.status[ticket.status]}
        style={{ width: 16, paddingTop: 2, alignItems: "center", marginRight: narrow ? 2 : 0 }}
      >
        <IconSwap
          swapKey={ticket.waitingFor || ticket.status === "not_started" ? "waiting" : ticket.status === "working" ? `working-${liveness}` : ticket.status}
          size={14}
        >
          <StatusIcon colors={colors} status={ticket.status} liveness={liveness} waiting={Boolean(ticket.waitingFor)} />
        </IconSwap>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          style={{
            color: muted ? colors.foregroundMuted : colors.foreground,
            fontSize: 13,
            lineHeight: 18,
            textDecorationLine: muted ? "line-through" : "none",
          }}
        >
          {ticket.title}
        </Text>
        {ticket.progress ? <ReportedProgressLine colors={colors} progress={ticket.progress} now={now} /> : null}
        {ticket.status === "working" && ticket.stage && ticket.stageSince ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
            {m.stageStarted(ticket.stage)}
            <When colors={colors} iso={ticket.stageSince} now={now} />
          </Text>
        ) : null}
        {ticket.status === "working" && ticket.workingSince ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
            {narrow ? m.startedWorking : m.workingSince}
            <When colors={colors} iso={ticket.workingSince} now={now} />
          </Text>
        ) : null}
        {ticket.waitingFor ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{m.waitsFor(shortTitle(ticket.waitingFor.title))}</Text>
        ) : null}
        {ticket.note ? <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{ticket.note}</Text> : null}
      </View>
      {/* Fixed slots so the Package icon and estimates line up down the list, whether or not a row has deliverables; they're listed in its dialog. The estimate slot fits "45m" up to "9h 45m"; longer ones grow rather than clip. */}
      <View accessibilityLabel={deliverables ? m.hasDeliverables(deliverables) : undefined} style={{ width: 12, height: 18, justifyContent: "center" }}>
        {deliverables ? <Icon name="Package" size={12} color={colors.foregroundMuted} /> : null}
      </View>
      <Text
        style={{ minWidth: 44, flexShrink: 0, textAlign: "right", color: colors.foregroundMuted, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] }}
      >
        {formatClientMinutes(locale, ticket.estimateMin)}
      </Text>
      {narrow ? null : (
        <View style={{ paddingTop: 2 }}>
          <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />
        </View>
      )}
    </PressableRow>
  );
}

function StatusIcon({ colors, status, liveness, waiting }: { colors: Colors; status: TicketStatus; liveness: Liveness; waiting: boolean }) {
  const { messages: m } = useProgressLanguage();
  if (waiting) return <StillDot color={colors.foregroundMuted} label={m.waiting} size={14} />;
  switch (status) {
    case "done":
      return <Icon name="Check" size={14} color={colors.statusSuccess} />;
    case "working":
      return <WorkingIcon liveness={liveness} accent={colors.accent} warning={colors.statusWarning} size={14} />;
    case "blocked":
      return <Icon name="Ban" size={14} color={colors.statusDanger} />;
    case "skipped":
      return <Icon name="CircleSlash" size={14} color={colors.foregroundMuted} />;
    default:
      // Every step still ahead gets the same dot; "Waits for" says which ones are held up.
      return <StillDot color={colors.foregroundMuted} label={m.waiting} size={14} />;
  }
}
