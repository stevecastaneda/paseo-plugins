import { type PluginWorkspacePanelProps, useAgent } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import React, { useState } from "react";
import { Text, View } from "react-native";
import { anyAgentRunning, type Dashboard, type Liveness, type Ticket, ticketLiveness } from "../shared/dashboard";
import { useRunningAgentIds } from "./agents-running";
import { formatClientMinutes, formatClientTimeOfDay, formatClientWorkDone, timelineLabel } from "./i18n";
import { type Link, ticketStory, type TimelineStep } from "../shared/ticket-story";
import { type Attachment, AttachmentList, deliverableAttachment, ticketSourceAttachment } from "./attachments";
import { StackedDialog } from "./dialog-stack";
import { IconSwap } from "./motion";
import { QuestionState } from "./questions";
import { PressableRow } from "./row";
import { StillDot, WorkingIcon } from "./spinner";
import { StatusBadge } from "./status-badge";
import { type TabEntry, TabStrip } from "./tabs";
import { TimeBar } from "./time-bar";
import { ReportedProgressPanel } from "./reported-progress";
import { WriteUp } from "./write-up";
import { useProgressLanguage } from "./language";

type Colors = PluginWorkspacePanelProps["theme"]["colors"];
type AttachmentContext = { workspaceId: string; workspaceDirectory: string; navigation?: PluginWorkspacePanelProps["navigation"] };

// A ticket's story, opened from its row: where its time went, and what came out
// of it. Its questions and previews open in the same dialog (see StackedDialog).
export function TicketDialogs({
  colors,
  dashboard,
  openId,
  setOpenId,
  now,
  liveness,
  compact,
  context,
}: {
  colors: Colors;
  dashboard: Dashboard;
  openId: string | null;
  setOpenId(id: string | null): void;
  now: number;
  liveness: Liveness;
  compact: boolean;
  context: AttachmentContext;
}) {
  return (
    <StackedDialog
      colors={colors}
      root={openId ? { kind: "ticket", id: openId } : null}
      onClose={() => setOpenId(null)}
      questions={[...dashboard.questions.open, ...dashboard.questions.answered]}
      dashboard={dashboard}
      now={now}
      liveness={liveness}
      compact={compact}
      context={context}
    />
  );
}

export function TicketStoryView({
  colors,
  dashboard,
  ticket,
  now,
  liveness: workspace,
  compact,
  context,
  onOpenAttachment,
  onOpenQuestion,
  onOpenAgent,
}: {
  colors: Colors;
  dashboard: Dashboard;
  ticket: Ticket;
  now: number;
  liveness: Liveness;
  // Paseo's phone-sized layout.
  compact: boolean;
  context: AttachmentContext;
  onOpenAttachment(attachment: Attachment, group: Attachment[]): void;
  onOpenQuestion(id: string): void;
  // Undefined where Paseo can't navigate to an agent.
  onOpenAgent?(agentId: string): void;
}) {
  const { messages: m, locale } = useProgressLanguage();
  const liveness = ticketLiveness(workspace, anyAgentRunning(ticket.agentIds, useRunningAgentIds()));
  const story = ticketStory(
    ticket,
    {
      deliverables: dashboard.deliverables,
      questions: [...dashboard.questions.open, ...dashboard.questions.answered].sort((a, b) => Date.parse(a.askedAt) - Date.parse(b.askedAt)),
      activity: [...dashboard.activity].reverse(),
    },
    now,
  );
  const over = story.workedMin - ticket.estimateMin >= 1;
  const byTime = [...story.questions, ...story.activity].some((item) => item.link === "by-time");
  const source = ticketSourceAttachment(ticket);
  // The ticker is run-wide: it's about this ticket when this ticket's agent set
  // it, or, without agents to go by, when this is the only ticket working.
  const ticker =
    dashboard.ticker &&
    ticket.status === "working" &&
    (dashboard.ticker.by ? dashboard.ticker.by === ticket.agentId : dashboard.tickets.filter((candidate) => candidate.status === "working").length === 1)
      ? dashboard.ticker.text
      : null;
  // What the badge doesn't say: the stage it's in, or what it waits for.
  const detail = ticket.waitingFor ? m.waitingDetail(ticket.waitingFor.id, ticket.waitingFor.title) : ticket.status === "working" ? ticket.stage : undefined;
  const timeline = story.timeline.map((step, index) => {
    const last = index === story.timeline.length - 1;
    // A current "Blocked" that's only waiting on another ticket reads as waiting, in the calm color.
    const shown =
      last && ticket.waitingFor && step.status === "blocked" ? { ...step, label: { kind: "waiting" as const, id: ticket.waitingFor.id }, waiting: true } : step;
    return <TimelineRow key={`${step.at}-${index}`} colors={colors} step={shown} last={last} now={now} liveness={liveness} />;
  });
  // Only tabs with something in them; the write-up leads when there is one.
  const tabs: Array<TabEntry<StoryTab> & { content: React.ReactNode }> = [
    ...(source
      ? [
          {
            id: "write-up" as const,
            label: m.writeUp,
            icon: "FileText",
            content: (
              <WriteUp
                colors={colors}
                source={source}
                workspaceId={context.workspaceId}
                workspaceDirectory={context.workspaceDirectory}
                onOpen={onOpenAttachment}
              />
            ),
          },
        ]
      : []),
    { id: "timeline", label: m.timeline, icon: "History", count: story.timeline.length, content: <View>{timeline}</View> },
    ...(story.activity.length
      ? [
          {
            id: "activity" as const,
            label: m.activity,
            icon: "Activity",
            count: story.activity.length,
            content: (
              <View>
                {story.activity.map((entry) => (
                  <View key={entry.id} style={{ flexDirection: "row", gap: 12, paddingVertical: 4 }}>
                    <Text style={{ flex: 1, color: colors.foreground, fontSize: 13, lineHeight: 19 }}>
                      {entry.text}
                      <LinkNote colors={colors} link={entry.link} />
                    </Text>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 19, fontVariant: ["tabular-nums"] }}>
                      {formatClientTimeOfDay(locale, entry.at, now)}
                    </Text>
                  </View>
                ))}
              </View>
            ),
          },
        ]
      : []),
    ...(story.questions.length
      ? [
          {
            id: "questions" as const,
            label: m.questions,
            icon: "MessageCircleQuestion",
            count: story.questions.length,
            content: (
              <View>
                {story.questions.map((question) => {
                  const chosen = question.answer ? question.options.find((option) => option.letter === question.answer!.choice) : undefined;
                  return (
                    <PressableRow
                      key={question.id}
                      colors={colors}
                      onSurface1
                      accessibilityRole="button"
                      accessibilityLabel={m.openItem(question.id)}
                      onPress={() => onOpenQuestion(question.id)}
                      style={{ flexDirection: "row", gap: 8, paddingVertical: 4, paddingHorizontal: 4, marginHorizontal: -4, borderRadius: 4 }}
                    >
                      <Text
                        style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18, fontWeight: "600", fontVariant: ["tabular-nums"], minWidth: 30 }}
                      >
                        {question.id}
                      </Text>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 18 }}>
                          {question.title}
                          <LinkNote colors={colors} link={question.link} />
                        </Text>
                        {question.answer ? (
                          <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                            {m.answered} <Text style={{ color: colors.statusSuccess, fontWeight: "600" }}>{question.answer.choice}</Text>
                            {chosen ? <Text style={{ color: colors.foreground }}>: {chosen.label}</Text> : null}
                          </Text>
                        ) : (
                          <QuestionState colors={colors} question={question} />
                        )}
                      </View>
                      <View style={{ paddingTop: 2 }}>
                        <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />
                      </View>
                    </PressableRow>
                  );
                })}
              </View>
            ),
          },
        ]
      : []),
    ...(story.deliverables.length
      ? [
          {
            id: "deliverables" as const,
            label: m.deliverables,
            icon: "Package",
            count: story.deliverables.length,
            content: (
              <AttachmentList
                colors={colors}
                attachments={story.deliverables.map(deliverableAttachment)}
                root={context.workspaceDirectory}
                onOpen={onOpenAttachment}
              />
            ),
          },
        ]
      : []),
  ];
  const tabKey = `${context.workspaceId}:${ticket.id}`;
  const [chosen, setChosen] = useState<StoryTab | undefined>(() => storyTabs.get(tabKey));
  const current = tabs.find((entry) => entry.id === chosen) ?? tabs[0];
  const choose = (id: StoryTab) => {
    storyTabs.set(tabKey, id);
    setChosen(id);
  };
  return (
    <View style={{ gap: 20 }}>
      {/* The summary: where it stands, how its time compares to the estimate, and who's on it. */}
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <StatusBadge colors={colors} status={ticket.status} waiting={Boolean(ticket.waitingFor)} />
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: 13, lineHeight: 18 }}>
            {detail}
          </Text>
          <Text
            accessibilityLabel={m.workedEstimate(formatClientMinutes(locale, story.workedMin), formatClientMinutes(locale, ticket.estimateMin))}
            style={{ color: over ? colors.statusDanger : colors.foregroundMuted, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] }}
          >
            {formatClientWorkDone(locale, story.workedMin, ticket.estimateMin)}
          </Text>
        </View>
        {/* A job's own progress says more than time against the estimate, so it takes the bar's place. */}
        {ticket.progress ? <ReportedProgressPanel colors={colors} progress={ticket.progress} now={now} /> : null}
        {ticket.progress?.percent === undefined ? <TimeBar colors={colors} workedMin={story.workedMin} estimateMin={ticket.estimateMin} /> : null}
        {ticker ? (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.foregroundMuted, fontSize: 13, lineHeight: 19 }}>
            {ticker}
          </Text>
        ) : null}
        {ticket.note ? <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 19 }}>{ticket.note}</Text> : null}
        {ticket.agentId ? <AgentRow colors={colors} agentId={ticket.agentId} onOpen={onOpenAgent} /> : null}
      </View>

      <View style={{ gap: 12 }}>
        {tabs.length > 1 ? <TabStrip colors={colors} tabs={tabs} selected={current.id} onSelect={choose} overflow={compact ? "scroll" : "fit"} /> : null}
        {current.content}
      </View>

      {byTime ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{m.byTimeHint(ticket.id, dashboard.run?.itemLabel ?? "Ticket")}</Text>
      ) : null}
    </View>
  );
}

type StoryTab = "write-up" | "timeline" | "activity" | "questions" | "deliverables";
// The tab chosen per ticket, kept for the app session, so coming back from a
// preview or reopening the ticket shows the same one.
const storyTabs = new Map<string, StoryTab>();

// Paseo titles a chat from the first line of its first message, cut at 60
// characters without an ellipsis (create-agent-title.ts); add the one it left off.
const PASEO_TITLE_CUT = 60;
function agentTitle(raw: string | null, fallback: string): string {
  const title = raw?.trim();
  if (!title) return fallback;
  return title.length === PASEO_TITLE_CUT ? `${title.trimEnd()}…` : title;
}

// The agent on a ticket, by its chat title. Pressing it
// opens that chat. Shown only while Paseo knows the agent; an archived one
// leaves nothing to open. Its state shows only when it needs the user.
function AgentRow({ colors, agentId, onOpen }: { colors: Colors; agentId: string; onOpen?(agentId: string): void }) {
  const { messages: m } = useProgressLanguage();
  const agent = useAgent(agentId, (snapshot) => ({
    title: snapshot.title,
    needsPermission: snapshot.requiresAttention && snapshot.attentionReason === "permission",
    hasError: snapshot.status === "error",
  }));
  if (!agent) return null;
  const title = agentTitle(agent.title, m.untitledAgent);
  const alert = agent.needsPermission ? { text: m.permissionNeeded, danger: false } : agent.hasError ? { text: m.agentError, danger: true } : null;
  const open = onOpen ? () => onOpen(agentId) : undefined;
  // A quiet line in the summary: who's on it, and the way to their chat.
  return (
    <PressableRow
      colors={colors}
      onSurface1
      disabled={!open}
      accessibilityRole="button"
      accessibilityLabel={m.openAgentChat(title)}
      onPress={open}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 3, paddingHorizontal: 6, marginHorizontal: -6, borderRadius: 4 }}
    >
      <Icon name="Bot" size={12} color={colors.foregroundMuted} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
        {title}
      </Text>
      {alert ? (
        <Text numberOfLines={1} style={{ flexShrink: 0, color: alert.danger ? colors.statusDanger : colors.statusWarning, fontSize: 12, lineHeight: 17 }}>
          {alert.text}
        </Text>
      ) : null}
      <View style={{ flex: 1 }} />
      {open ? (
        <Text numberOfLines={1} style={{ flexShrink: 0, color: colors.foregroundMuted, fontSize: 12, lineHeight: 17, fontWeight: "500" }}>
          {m.openChat}
        </Text>
      ) : null}
    </PressableRow>
  );
}

function LinkNote({ colors, link }: { colors: Colors; link: Link }) {
  const { messages: m } = useProgressLanguage();
  return link === "by-time" ? <Text style={{ color: colors.foregroundMuted, opacity: 0.7 }}>{m.byTime}</Text> : null;
}

// The same icons as the ticket rows, so a step reads like the status it was.
// Past stage steps get an accent ringed dot: work that happened, now over.
function Marker({ colors, step }: { colors: Colors; step: TimelineStep & { waiting?: boolean } }) {
  const { messages: m } = useProgressLanguage();
  if (step.waiting || (step.status === "not_started" && step.label.kind !== "added")) return <StillDot color={colors.foregroundMuted} label={m.waiting} />;
  const icon =
    step.label.kind === "added"
      ? { name: "CirclePlus", color: colors.foregroundMuted }
      : step.status === "done"
        ? { name: "CircleCheck", color: colors.statusSuccess }
        : step.status === "blocked"
          ? { name: "Ban", color: colors.statusDanger }
          : step.status === "skipped"
            ? { name: "CircleSlash", color: colors.foregroundMuted }
            : { name: "CircleDot", color: colors.accent };
  return <Icon name={icon.name} size={12} color={icon.color} />;
}

// One line per step: its status icon, what it was, when it began and how long
// it took.
function TimelineRow({
  colors,
  step,
  last,
  now,
  liveness,
}: {
  colors: Colors;
  step: TimelineStep & { waiting?: boolean };
  last: boolean;
  now: number;
  liveness: Liveness;
}) {
  const { messages: m, locale } = useProgressLanguage();
  const current = last && step.minutes !== null;
  const working = current && step.status === "working";
  return (
    <View style={{ paddingVertical: 4, gap: 2 }}>
      {/* Same 14px slot and gap as attachment rows, so text lines up across sections. */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 14, alignItems: "center" }}>
          <IconSwap swapKey={working ? `working-${liveness}` : step.waiting ? "waiting" : step.status} size={12}>
            {working ? <WorkingIcon liveness={liveness} accent={colors.accent} warning={colors.statusWarning} /> : <Marker colors={colors} step={step} />}
          </IconSwap>
        </View>
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: 13, lineHeight: 18 }}>
          {timelineLabel(m, step.label)}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] }}>
          {formatClientTimeOfDay(locale, step.at, now)}
        </Text>
        {/* A fixed column, so durations line up down the list. */}
        <Text
          numberOfLines={1}
          style={{
            minWidth: 84,
            textAlign: "right",
            color: current ? colors.foreground : colors.foregroundMuted,
            fontSize: 12,
            lineHeight: 18,
            fontVariant: ["tabular-nums"],
          }}
        >
          {step.minutes !== null ? (current ? m.soFar(formatClientMinutes(locale, step.minutes)) : formatClientMinutes(locale, step.minutes)) : ""}
        </Text>
      </View>
      {step.notes.map((note, index) => (
        <Text key={index} style={{ paddingStart: 20, color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
          {note}
        </Text>
      ))}
    </View>
  );
}
