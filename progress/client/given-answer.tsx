import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import React from "react";
import { Text } from "react-native";
import type { Question } from "../shared/dashboard";
import { useProgressLanguage } from "./language";

interface GivenAnswerProps {
  colors: PluginWorkspacePanelProps["theme"]["colors"];
  question: Question;
}

// What became of the answer given: who has it, or what it waits for. A choice
// that went out already says so on its button.
export function GivenAnswerRow({ colors, question }: GivenAnswerProps) {
  const { messages: m } = useProgressLanguage();
  const { given } = question;
  if (!given || (given.state === "sent" && "choice" in given.answer)) return null;
  const { answer, state } = given;
  return (
    <Text selectable style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
      {state === "queued" ? m.answerQueued : m.youSent}
      {m.colon}
      <Text style={{ color: colors.foreground }}>{"words" in answer ? answer.words : `${question.id} ${answer.choice}`}</Text>
    </Text>
  );
}
