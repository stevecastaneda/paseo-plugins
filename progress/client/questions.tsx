import { type PluginWorkspacePanelProps, useAgent, useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import React, { useState } from "react";
import { Text, View } from "react-native";
import { type Answer, answerMessage, plainQuestionId, sameAnswer } from "../shared/answers";
import { prepareAnswerCopy } from "../shared/rpc";
import { useQueryClient } from "@tanstack/react-query";
import type { Question } from "../shared/dashboard";
import { AttachmentList, type Attachment, questionAttachments } from "./attachments";
import { PressableRow } from "./row";
import { ShowMoreRow, usePaged } from "./show-more";
import { PressScale } from "./motion";
import { useSendAnswer } from "./send-answer";
import { AnswerButton, type ButtonFill } from "./answer-button";
import { GivenAnswerRow } from "./given-answer";
import { draftKey, OwnAnswer } from "./own-answer";
import { StackedDialog } from "./dialog-stack";
import { raised } from "./surfaces";
import { When } from "./when";
import { useProgressLanguage } from "./language";

type Colors = PluginWorkspacePanelProps["theme"]["colors"];

export function useCopy({ workspaceId, workspaceDirectory }: AttachmentContext) {
  const { messages: m } = useProgressLanguage();
  const toast = useToast();
  const prepare = useRpc(prepareAnswerCopy);
  const cache = useQueryClient();
  return async function copy(question: Question, answer?: Answer): Promise<boolean> {
    const payload = answer ? answerMessage(question, answer) : plainQuestionId(question.id) ? question.id : null;
    try {
      if (!payload) throw new Error("Invalid reply reference");
      const { result } = await prepare({ workspaceId, workspaceDirectory, questionId: question.id, askedAt: question.askedAt, binding: question.binding ?? "" });
      if (result !== "ready") {
        void cache.invalidateQueries({ queryKey: ["progress", "dashboard"] });
        toast.error(result === "closed" ? m.sendClosed(question.id) : m.answerChanged(question.id));
        return false;
      }
      await copyText(payload);
      toast.show(m.copiedReply(payload), { variant: "success" });
      return true;
    } catch {
      toast.error(m.copyFailure);
      return false;
    }
  };
}

// Questions waiting on the user. They sit at the top of the panel.
// Where a question's attachments open: the panel's workspace, and its browser.
export interface AttachmentContext {
  workspaceId: string;
  workspaceDirectory: string;
  navigation?: PluginWorkspacePanelProps["navigation"];
}

export function QuestionsSection({
  colors,
  questions,
  answered,
  now,
  context,
}: {
  colors: Colors;
  questions: Question[];
  // So a question answered while its dialog is open shows the answer instead of vanishing.
  answered: Question[];
  now: number;
  context: AttachmentContext;
}) {
  const { messages: m } = useProgressLanguage();
  const [openId, setOpenId] = useState<string | null>(null);
  const copy = useCopy(context);
  return (
    <View style={{ margin: 12, marginBottom: 0, borderWidth: 1, borderColor: colors.accent, borderRadius: 6, overflow: "hidden" }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <Icon name="MessageCircleQuestion" size={14} color={colors.accent} />
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" }}>
          {m.questions}
        </Text>
        <View
          style={{ borderWidth: 1, borderColor: colors.accent, backgroundColor: colors.accent, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1 }}
        >
          <Text style={{ color: colors.accentForeground, fontSize: 11, lineHeight: 16 }}>{m.waitingCount(questions.length)}</Text>
        </View>
      </View>
      {questions.map((question, index) => (
        <QuestionRow
          key={question.id}
          colors={colors}
          question={question}
          first={index === 0}
          onOpen={() => setOpenId(question.id)}
          onCopy={() => void copy(question)}
        />
      ))}
      <StackedDialog
        colors={colors}
        root={openId ? { kind: "question", id: openId } : null}
        onClose={() => setOpenId(null)}
        questions={[...questions, ...answered]}
        now={now}
        context={context}
      />
    </View>
  );
}

// Settled questions, one line each (title and the choice). Press a row for the rest.
// Rows only: the panel's tabbed card supplies the frame.
export function AnsweredQuestionsList({ colors, questions, now, context }: { colors: Colors; questions: Question[]; now: number; context: AttachmentContext }) {
  const { messages: m } = useProgressLanguage();
  const [openId, setOpenId] = useState<string | null>(null);
  const paged = usePaged(questions);
  return (
    <View>
      {paged.shown.map((question, index) => {
        return (
          <View key={question.id} style={{ borderTopWidth: index ? 1 : 0, borderTopColor: colors.border }}>
            <PressableRow
              colors={colors}
              accessibilityRole="button"
              accessibilityLabel={m.details(question.id)}
              onPress={() => setOpenId(question.id)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 8 }}
            >
              {/* Room for two-digit ids so titles line up; longer ones widen instead of wrapping. */}
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foregroundMuted,
                  fontSize: 12,
                  lineHeight: 17,
                  fontWeight: "600",
                  fontVariant: ["tabular-nums"],
                  minWidth: 30,
                  flexShrink: 0,
                }}
              >
                {question.id}
              </Text>
              <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                {question.title}
                {"  "}
                <RecordedChoice colors={colors} question={question} />
              </Text>
              <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />
            </PressableRow>
          </View>
        );
      })}
      <ShowMoreRow colors={colors} total={questions.length} paged={paged} />
      <StackedDialog
        colors={colors}
        root={openId ? { kind: "question", id: openId } : null}
        onClose={() => setOpenId(null)}
        questions={questions}
        now={now}
        context={context}
      />
    </View>
  );
}

// The label travels with the value in compact lists, ticket rows and the full question, even for free-form choices.
export function RecordedChoice({ colors, question }: { colors: Colors; question: Question }) {
  const { messages: m } = useProgressLanguage();
  const answer = question.answer!;
  const chosen = question.options.find((option) => option.letter === answer.choice);
  return (
    <Text>
      {m.agentRecordedAnswer}{m.colon}
      <Text style={{ color: colors.statusSuccess, fontWeight: "600" }}>{answer.choice}</Text>
      {chosen ? ` ${chosen.label}` : ""}
    </Text>
  );
}

function AnswerSummary({ colors, question, now }: { colors: Colors; question: Question; now: number }) {
  const { messages: m } = useProgressLanguage();
  const answer = question.answer!;
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 19 }}>
        <RecordedChoice colors={colors} question={question} />
        <Text style={{ color: colors.foregroundMuted }}>{answer.changedCourse ? m.changedCourse : ""}</Text>
      </Text>
      {answer.words ? <Text style={{ color: colors.foregroundMuted }}>{m.recordedWords}{m.colon}{answer.words}</Text> : null}
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{m.answerHistoryNote}</Text>
      <Text style={{ color: colors.foregroundMuted, fontSize: 11, lineHeight: 16 }}>
        {m.answerRecorded}
        <When colors={colors} iso={answer.at} now={now} />
      </Text>
    </View>
  );
}

function QuestionRow({ colors, question, first, onOpen, onCopy }: { colors: Colors; question: Question; first: boolean; onOpen(): void; onCopy(): void }) {
  const { messages: m } = useProgressLanguage();
  return (
    <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 10, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: colors.border }}>
      <PressScale
        accessibilityRole="button"
        accessibilityLabel={m.copyQuestion(question.id)}
        onPress={onCopy}
        hitSlop={6}
        outerStyle={{ alignSelf: "flex-start", marginTop: 1 }}
        style={({ pressed }) => ({
          // One width for every id, so the questions beside them start on one edge.
          minWidth: 34,
          alignItems: "center",
          paddingHorizontal: 6,
          borderRadius: 999,
          backgroundColor: pressed ? colors.surface2 : colors.surface1,
          ...raised(colors),
        })}
      >
        <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 17, fontWeight: "600" }}>{question.id}</Text>
      </PressScale>
      <PressableRow
        colors={colors}
        accessibilityRole="button"
        accessibilityLabel={m.questionChoices(question.id)}
        onPress={onOpen}
        style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 8, borderRadius: 4, margin: -4, padding: 4 }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 19 }}>{question.question}</Text>
          <QuestionState colors={colors} question={question} />
        </View>
        {/* Optical: centers the 14px chevron on the 19px first line. */}
        <View style={{ paddingTop: 2.5 }}>
          <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />
        </View>
      </PressableRow>
    </View>
  );
}

// A question dialog's body, also shown inside a ticket's dialog. `children` go at the end.
export function QuestionView({
  colors,
  question,
  now,
  root,
  workspaceId,
  onCopy,
  onSent,
  onOpenAttachment,
  children,
}: {
  colors: Colors;
  question: Question;
  now: number;
  // The worktree root the attachments' paths are relative to.
  root: string;
  workspaceId: string;
  onCopy(answer: Answer): void;
  onSent(): void;
  onOpenAttachment(attachment: Attachment, group: Attachment[]): void;
  children?: React.ReactNode;
}) {
  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <Text selectable style={{ color: colors.foreground, fontSize: 13, lineHeight: 19 }}>{question.question}</Text>
        {!question.answer ? <QuestionState colors={colors} question={question} /> : null}
      </View>
      {question.answer ? <AnswerSummary colors={colors} question={question} now={now} /> : null}
      <QuestionDetail
        colors={colors}
        question={question}
        now={now}
        root={root}
        workspaceId={workspaceId}
        onSurface1
        onCopy={onCopy}
        onSent={onSent}
        onOpenAttachment={onOpenAttachment}
      />
      {children}
    </View>
  );
}

// Under an open question: whether the agent stopped, waits, or builds its pick,
// and its pick when there are no lettered options to tag.
export function QuestionState({ colors, question }: { colors: Colors; question: Question }) {
  const { messages: m } = useProgressLanguage();
  const value = { color: colors.foreground };
  // The letter alone means nothing in the rows that don't list the options.
  const pick = question.options.find((option) => option.letter === question.recommended);
  return (
    <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
      {question.state === "building" ? (
        <>
          {m.buildingWith}
          <Text style={value}>
            {question.recommended}
            {pick ? `${m.colon}${pick.label}` : ""}
          </Text>
        </>
      ) : (
        <>
          {!question.options.length && question.recommended ? (
            <>
              {m.recommended}
              {m.colon}
              <Text style={value}>{question.recommended}</Text>
              {m.sentenceBreak}
            </>
          ) : null}
          {question.state === "stopped" ? m.agentStopped : m.waitingForYou}
          {question.big ? (
            <>
              {m.sentenceBreak}
              <Text style={value}>{m.big}</Text>
              {m.colon}
              {question.big}
            </>
          ) : null}
        </>
      )}
    </Text>
  );
}

// `onSurface1` when drawn on a surface1 background (Paseo's dialogs), so the
// Send and Copy buttons still stand off it.
export function QuestionDetail({
  colors,
  question,
  now,
  root,
  workspaceId,
  onCopy,
  onSent,
  onOpenAttachment,
  onSurface1 = false,
}: {
  colors: Colors;
  question: Question;
  now: number;
  root: string;
  workspaceId: string;
  onCopy(answer: Answer): void;
  // A choice went out to the agent that asked.
  onSent(): void;
  onOpenAttachment(attachment: Attachment, group: Attachment[]): void;
  onSurface1?: boolean;
}) {
  const { messages: m } = useProgressLanguage();
  const button = onSurface1 ? { rest: colors.surface2, pressed: colors.surface1 } : { rest: colors.surface1, pressed: colors.surface2 };
  return (
    <View style={{ gap: 8, paddingTop: 2 }}>
      {question.options.map((option) => {
        const recommended = option.letter === question.recommended;
        // Once recorded, the border marks the agent's entry; before that, its recommendation.
        const chosen = question.answer?.choice === option.letter;
        const borderColor = question.answer ? (chosen ? colors.statusSuccess : colors.border) : recommended ? colors.accent : colors.border;
        const settled = Boolean(question.answer);
        return (
          <View
            key={option.letter}
            style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 8, borderRadius: 12, borderWidth: 1, borderColor }}
          >
            <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600", width: 14 }}>{option.letter}</Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text selectable style={{ color: colors.foreground, fontSize: 13, lineHeight: 18 }}>
                {option.label}
                {chosen ? <Text style={{ color: colors.statusSuccess }}>{"  " + m.agentRecordedAnswer}</Text> : null}
                {recommended ? <Text style={{ color: settled ? colors.foregroundMuted : colors.accent }}>{"  " + m.recommended}</Text> : null}
              </Text>
              {option.consequence ? (
                <Text selectable style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                  {option.consequence}
                </Text>
              ) : null}
            </View>
            {!question.answer ? (
              <AnswerButtons
                colors={colors}
                button={button}
                question={question}
                letter={option.letter}
                workspaceId={workspaceId}
                root={root}
                onCopy={() => onCopy({ choice: option.letter })}
                onSent={onSent}
              />
            ) : null}
          </View>
        );
      })}
      {!question.answer ? (
        <OwnAnswer
          key={draftKey(workspaceId, question)}
          colors={colors}
          button={button}
          question={question}
          workspaceId={workspaceId}
          root={root}
          onCopy={onCopy}
          onSent={onSent}
        />
      ) : null}
      {!question.answer && question.given ? <GivenAnswerRow colors={colors} button={button} question={question} workspaceId={workspaceId} root={root} /> : null}
      {question.background ? (
        <Text selectable style={{ color: colors.foreground, fontSize: 13, lineHeight: 19 }}>{question.background}</Text>
      ) : null}
      <AttachmentList colors={colors} attachments={questionAttachments(question)} onOpen={onOpenAttachment} />
      <Text style={{ color: colors.foregroundMuted, fontSize: 11, lineHeight: 16 }}>
        {m.asked}
        <When colors={colors} iso={question.askedAt} now={now} />
      </Text>
    </View>
  );
}

type AnswerButtonsProps = {
  colors: Colors;
  button: ButtonFill;
  question: Question;
  letter: string;
  workspaceId: string;
  root: string;
  onCopy(): void;
  onSent(): void;
};

// Send when the agent that asked can be reached from Paseo, Copy otherwise.
function AnswerButtons(props: AnswerButtonsProps) {
  const { question, letter } = props;
  if (!answerMessage(question, { choice: letter })) return null;
  if (question.agentId) return <SendOrCopy {...props} agentId={question.agentId} />;
  return <CopyChoice {...props} />;
}

function SendOrCopy({ agentId, ...props }: AnswerButtonsProps & { agentId: string }) {
  const { colors, button, question, letter, workspaceId, root, onSent } = props;
  const { messages: m } = useProgressLanguage();
  const { send } = useSendAnswer({ workspaceId, root });
  // Only an agent in this workspace: the progress file names the agent, and
  // another workspace's agent has no business with this answer.
  const here = useAgent(agentId, (agent) => agent.workspaceId === workspaceId);
  if (!here) return <CopyChoice {...props} />;
  const given = question.given && sameAnswer(question.given.answer, { choice: letter }) ? question.given.state : undefined;
  const done = given === "sent" || given === "queued";
  const label = given === "sent" ? m.choiceSent : given === "queued" ? m.choiceQueued : undefined;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <AnswerButton
        colors={colors}
        button={button}
        icon={given === "sent" ? "Check" : given === "queued" ? "Clock" : "ArrowUp"}
        label={label}
        accessibilityLabel={done ? `${question.id} ${letter}${m.colon}${label}` : m.sendChoiceToAgent(question.id, letter)}
        disabled={done}
        onPress={() => {
          void send(question, { choice: letter }).then((accepted) => { if (accepted) onSent(); });
        }}
      />
      <CopyChoice {...props} />
    </View>
  );
}

function CopyChoice({ colors, button, question, letter, onCopy }: AnswerButtonsProps) {
  const { messages: m } = useProgressLanguage();
  return <AnswerButton colors={colors} button={button} icon="Copy" accessibilityLabel={m.copyChoiceForAgent(question.id, letter)} onPress={onCopy} />;
}
