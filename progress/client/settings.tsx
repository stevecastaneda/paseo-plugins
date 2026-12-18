import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { SettingsAction, SettingsCard, SettingsRow, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import React, { type ReactNode, useState } from "react";
import { Text, View } from "react-native";
import { DEFAULT_QUESTION_MODE, QUESTION_MODES } from "../shared/question-modes";
import { readSkill } from "../shared/rpc";
import { answerSettings, questionSettings, LANGUAGE_PREFERENCES, type LanguagePreference, WHEN_WORKING } from "../shared/settings";
import { parseBlocks, withoutTitle } from "../shared/blocks";
import { errorText } from "./errors";
import { useProgressLanguage } from "./language";
import { useSkill, useToolsState } from "./launcher";
import { BlockView } from "./blocks";

export function QuestionSettings({ theme, host }: PluginSurfaceProps) {
  return (
    <>
      <QuestionModeSettings theme={theme} />
      <AnswerSettings theme={theme} />
      <DisplaySettings theme={theme} />
      <SkillSettings colors={theme.colors} hostId={host.id} />
      <ToolsSettings colors={theme.colors} hostId={host.id} />
    </>
  );
}

type Colors = PluginSurfaceProps["theme"]["colors"];

// Paseo's SettingsSection has no icon slot, so this copies its layout and adds one.
function Section({ colors, icon, title, children }: { colors: Colors; icon: string; title: string; children: ReactNode }) {
  return (
    <View style={{ marginBottom: 24 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12, marginLeft: 4 }}>
        <Icon name={icon} size={14} color={colors.foregroundMuted} />
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontWeight: "400" }}>{title}</Text>
      </View>
      <View style={{ gap: 12 }}>{children}</View>
    </View>
  );
}

function AnswerSettings({ theme }: Pick<PluginSurfaceProps, "theme">) {
  const { messages: m } = useProgressLanguage();
  const settings = useSettings(answerSettings);
  const muted = { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 };
  return (
    <Section colors={theme.colors} icon="Send" title={m.answers}>
      {settings.status === "loading" ? (
        <Text style={muted}>{m.loadingSettings}</Text>
      ) : settings.status !== "ready" ? (
        <SettingsRecovery colors={theme.colors} settings={settings} />
      ) : (
        <SettingsCard>
          <SettingsSelect
            label={m.whenWorking}
            hint={m.whenWorkingChoices[settings.values.whenWorking].hint}
            error={settings.saveError}
            value={settings.values.whenWorking}
            options={WHEN_WORKING.map((value) => ({ value, label: m.whenWorkingChoices[value].label }))}
            disabled={settings.saving}
            onValueChange={(whenWorking) => void settings.save({ ...settings.values, whenWorking }, settings.revision)}
          />
        </SettingsCard>
      )}
    </Section>
  );
}

const LANGUAGE_LABELS: Record<Exclude<LanguagePreference, "system">, string> = {
  en: "English",
  es: "Español",
  ko: "한국어",
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
};

function DisplaySettings({ theme }: Pick<PluginSurfaceProps, "theme">) {
  const { messages: m, settings } = useProgressLanguage();
  const muted = { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 };
  const options = LANGUAGE_PREFERENCES.map((value) => ({ value, label: value === "system" ? m.systemLanguage : LANGUAGE_LABELS[value] }));
  return (
    <Section colors={theme.colors} icon="Languages" title={m.display}>
      {settings.status === "loading" ? (
        <Text style={muted}>{m.loadingSettings}</Text>
      ) : settings.status !== "ready" ? (
        <SettingsRecovery colors={theme.colors} settings={settings} />
      ) : (
        <SettingsCard>
          <SettingsSelect
            label={m.language}
            hint={m.languageHint}
            value={settings.values.language}
            options={options}
            disabled={settings.saving}
            error={settings.saveError}
            onValueChange={(language) => void settings.save({ ...settings.values, language }, settings.revision)}
          />
        </SettingsCard>
      )}
    </Section>
  );
}

function SkillSettings({ colors, hostId }: { colors: Colors; hostId: string }) {
  const { messages: m } = useProgressLanguage();
  const skill = useSkill(hostId);
  const fetchSkill = useRpc(readSkill);
  const document = useQuery({ queryKey: ["progress", "skill-document", hostId], queryFn: () => fetchSkill({}), staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const blocks = document.data ? withoutTitle(parseBlocks(document.data.markdown)) : [];
  const muted = { color: colors.foregroundMuted, fontSize: 13, lineHeight: 19 };
  return (
    <Section colors={colors} icon="Sparkles" title={m.agentSkill}>
      <SettingsCard>
        <SettingsAction label={m.skillName} hint={document.data?.description || undefined} actionLabel={m.viewSkill} onPress={() => setOpen(true)} />
        {skill.notice?.action ? (
          <SettingsAction
            label={skill.state === "outdated" ? m.skillOutOfDate : m.skillNotInstalled}
            hint={skill.notice.text}
            actionLabel={skill.pending ? m.installing : skill.notice.action}
            disabled={skill.pending}
            onPress={skill.install}
          />
        ) : null}
      </SettingsCard>
      {/* Paseo draws the modal outside this tree, past the language context, so it only gets finished text. */}
      <Modal title={m.skillName} icon={<Icon name="Sparkles" size={16} color={colors.foregroundMuted} />} open={open} onOpenChange={setOpen}>
        <Modal.Content>
          {document.error ? (
            <Text style={muted}>{m.readError(errorText(document.error, m.unknownError))}</Text>
          ) : !document.data ? (
            <Text style={muted}>{m.loading}</Text>
          ) : (
            <View style={{ gap: 8 }}>
              {blocks.map((block, index) => (
                <BlockView key={index} colors={colors} block={block} first={index === 0} />
              ))}
            </View>
          )}
        </Modal.Content>
      </Modal>
    </Section>
  );
}

// Whether agents get the Progress tools, and how to turn them on.
function ToolsSettings({ colors, hostId }: { colors: Colors; hostId: string }) {
  const { messages: m } = useProgressLanguage();
  const tools = useToolsState(hostId);
  if (!tools) return null;
  return (
    <Section colors={colors} icon="Wrench" title={m.agentTools}>
      <SettingsCard>
        <SettingsRow label={m.paseoTools} hint={tools === "on" ? m.toolsOn : m.toolsNote[1]}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>{tools === "on" ? m.toolsStateOn : m.toolsStateOff}</Text>
        </SettingsRow>
      </SettingsCard>
    </Section>
  );
}

function QuestionModeSettings({ theme }: Pick<PluginSurfaceProps, "theme">) {
  const { messages: m } = useProgressLanguage();
  const settings = useSettings(questionSettings);
  const muted = { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 };
  return (
    <Section colors={theme.colors} icon="MessageCircleQuestion" title={m.questions}>
      {settings.status === "loading" ? (
        <Text style={muted}>{m.loadingSettings}</Text>
      ) : settings.status !== "ready" ? (
        <SettingsRecovery colors={theme.colors} settings={settings} resetLabel={m.resetTo(m.questionModes[DEFAULT_QUESTION_MODE].label)} />
      ) : (
        <SettingsCard>
          <SettingsSelect
            label={m.questionMode}
            hint={m.questionModes[settings.values.mode].hint}
            error={settings.saveError}
            value={settings.values.mode}
            options={QUESTION_MODES.map((value) => ({ value, label: m.questionModes[value].label }))}
            disabled={settings.saving}
            onValueChange={(mode) => void settings.save({ ...settings.values, mode }, settings.revision)}
          />
        </SettingsCard>
      )}
    </Section>
  );
}

function SettingsRecovery({
  colors,
  settings,
  resetLabel,
}: {
  colors: Colors;
  settings: { status: "error" | "invalid"; error: string; reload(): Promise<void>; reset(): Promise<boolean> };
  resetLabel?: string;
}) {
  const { messages: m } = useProgressLanguage();
  return (
    <>
      <Text style={{ color: colors.foregroundMuted, fontSize: 13, lineHeight: 19 }}>{settings.error}</Text>
      <SettingsCard>
        <SettingsAction label={m.tryAgain} actionLabel={m.reload} onPress={settings.reload} />
        {settings.status === "invalid" ? (
          <SettingsAction label={resetLabel ?? m.resetTo(m.systemLanguage)} actionLabel={m.reset} onPress={settings.reset} />
        ) : null}
      </SettingsCard>
    </>
  );
}
