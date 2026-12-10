import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView as PopoverScrollView } from "@getpaseo/plugin/client/ui";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, View, type TextStyle, type ViewStyle } from "react-native";
import type { SetupCommand, SetupSnapshot, SetupStatus } from "../shared/setup";
import {
  blockedExplanation,
  completedDurationMs,
  errorRepeatsLog,
  failedCommand,
  formatDuration,
  headline,
  processCarriageReturns,
  runningCommand,
} from "../shared/snapshot";

type PluginTheme = PluginButtonContentProps["theme"];
type Colors = PluginTheme["colors"];

const LOG_HEIGHT = 200;
const MONO = Platform.OS === "web" ? "ui-monospace, Menlo, monospace" : Platform.OS === "android" ? "monospace" : "Menlo";

function StatusIcon({ status, colors }: { status: SetupStatus; colors: Colors }) {
  if (status === "running") return <ActivityIndicator size={14} color={colors.accent} />;
  if (status === "completed") {
    return <Icon name="CircleCheck" size={14} color={colors.statusSuccess} />;
  }
  if (status === "blocked") return <Icon name="CircleAlert" size={14} color={colors.statusWarning} />;
  return <Icon name="CircleAlert" size={14} color={colors.statusDanger} />;
}

function defaultCommandIndex(commands: readonly SetupCommand[]): number | null {
  const command = runningCommand(commands) ?? failedCommand(commands) ?? commands[commands.length - 1];
  return command?.index ?? null;
}

/** Popover body for the top-bar setup button: overall status, each command, and one log. */
export function SetupPopover({
  theme,
  snapshot,
  runningSinceMs,
  onDismiss,
  onRunSetup,
}: {
  theme: PluginTheme;
  snapshot: SetupSnapshot | null;
  runningSinceMs: number | null;
  onDismiss(): void;
  /** Runs a blocked setup; resolves with an error message, or null once it starts. */
  onRunSetup(): Promise<string | null>;
}) {
  const { colors } = theme;
  const [nowMs, setNowMs] = useState(() => Date.now());
  // null follows the running command; a press pins the log to that command.
  const [pinned, setPinned] = useState<number | null>(null);
  const logRef = useRef<ScrollView>(null);
  const [starting, setStarting] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const running = snapshot?.status === "running";

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [running]);

  const commands = snapshot?.detail.commands ?? [];
  const selectedIndex = pinned !== null && commands.some((command) => command.index === pinned) ? pinned : defaultCommandIndex(commands);
  const selected = commands.find((command) => command.index === selectedIndex) ?? null;
  const overallLog = snapshot?.detail.log ?? "";
  const rawLog = selected ? selected.log.trim() || (selected.status === "running" ? overallLog : "") : overallLog;
  const log = processCarriageReturns(rawLog).trimEnd();

  useEffect(() => {
    logRef.current?.scrollToEnd({ animated: false });
  }, [log]);

  const styles = useMemo(() => makeStyles(colors), [colors]);

  if (!snapshot) {
    return (
      <View style={styles.waiting}>
        <ActivityIndicator size={14} color={colors.foregroundMuted} />
        <Text style={styles.muted}>Waiting for setup…</Text>
      </View>
    );
  }

  const elapsedMs = running && runningSinceMs ? Math.max(0, nowMs - runningSinceMs) : 0;
  // The running step's own time: all of setup so far, less the finished steps.
  const stepElapsedMs = Math.max(0, elapsedMs - completedDurationMs(commands));
  // The command line below names the step, so the title only says where setup is.
  const title = snapshot.status === "failed" ? "Setup failed" : snapshot.status === "running" ? "Setting up worktree" : headline(snapshot);
  // The failed step's row and log already say what Paseo's error says.
  const showError =
    snapshot.status === "failed" &&
    Boolean(snapshot.error?.trim()) &&
    (!selected || selected.status === "failed") &&
    !errorRepeatsLog(snapshot.error ?? "", failedCommand(commands));

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.iconSlot}>
          <StatusIcon status={snapshot.status} colors={colors} />
        </View>
        <View style={styles.headerText}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {snapshot.detail.branchName ? (
            <Text style={styles.muted} numberOfLines={1}>
              {snapshot.detail.branchName}
            </Text>
          ) : null}
        </View>
        {/* The clock while setup runs; Dismiss once it's done. The header stays put, so
            Dismiss stays in view when a long result makes the popover scroll. */}
        {running ? (
          elapsedMs > 0 ? (
            <Text style={styles.duration}>{formatDuration(elapsedMs)}</Text>
          ) : null
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={onDismiss}
            style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [styles.dismiss, hovered || pressed ? styles.dismissActive : null]}
          >
            <Text style={styles.dismissLabel}>Dismiss</Text>
          </Pressable>
        )}
      </View>

      <PopoverScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        {snapshot.status === "blocked" ? (
          <>
            <Text style={styles.explain} selectable>
              {blockedExplanation(snapshot)}
            </Text>
            {runError ? (
              <Text style={styles.error} selectable>
                {runError}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              aria-busy={starting}
              disabled={starting}
              onPress={async () => {
                setStarting(true);
                setRunError(null);
                try {
                  setRunError(await onRunSetup());
                } catch (error) {
                  setRunError(error instanceof Error ? error.message : String(error));
                } finally {
                  setStarting(false);
                }
              }}
              style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [
                styles.run,
                starting ? styles.runBusy : hovered || pressed ? styles.runActive : null,
              ]}
            >
              <Text style={styles.runLabel}>{starting ? "Starting setup…" : "Run setup"}</Text>
            </Pressable>
          </>
        ) : null}

        {snapshot.status !== "blocked" && commands.length > 1 ? (
          <View style={styles.commands}>
            {commands.map((command) => {
              const isSelected = command.index === selectedIndex;
              const duration =
                typeof command.durationMs === "number"
                  ? formatDuration(command.durationMs)
                  : command.status === "running" && elapsedMs > 0
                    ? formatDuration(stepElapsedMs)
                    : null;
              return (
                <Pressable
                  key={`${command.index}:${command.command}`}
                  accessibilityRole="button"
                  aria-selected={isSelected}
                  aria-pressed={isSelected}
                  accessibilityLabel={`Show log for ${command.command}`}
                  onPress={() => setPinned(command.index)}
                  style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [
                    styles.row,
                    isSelected || hovered || pressed ? styles.rowActive : null,
                  ]}
                >
                  <View style={styles.iconSlot}>
                    <StatusIcon status={command.status} colors={colors} />
                  </View>
                  <Text style={styles.command} numberOfLines={1}>
                    {command.command}
                  </Text>
                  {duration ? <Text style={styles.duration}>{duration}</Text> : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {showError ? (
          <Text style={styles.error} selectable>
            {snapshot.error}
          </Text>
        ) : null}

        {snapshot.status === "blocked" ? null : snapshot.status === "completed" && commands.length === 0 && !log ? (
          <Text style={styles.muted}>No setup commands ran in this worktree.</Text>
        ) : (
          <View style={styles.logGroup}>
            {commands.length === 1 && selected ? (
              <Text style={styles.singleCommand} numberOfLines={2}>
                {selected.command}
              </Text>
            ) : null}
            <ScrollView ref={logRef} style={styles.logBox} contentContainerStyle={styles.logPad}>
              <Text style={log ? styles.log : styles.muted} selectable>
                {log || "No output yet."}
              </Text>
            </ScrollView>
          </View>
        )}
      </PopoverScrollView>
    </View>
  );
}

function makeStyles(colors: Colors) {
  return {
    // Since Paseo 0.20 a popover is a bare canvas with no padding or scroll view of its own.
    root: { flex: 1, minHeight: 0 } satisfies ViewStyle,
    scroll: { flex: 1 } satisfies ViewStyle,
    body: { paddingHorizontal: 12, paddingBottom: 12, gap: 12 } satisfies ViewStyle,
    waiting: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 12,
      paddingVertical: 16,
    } satisfies ViewStyle,
    header: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12 } satisfies ViewStyle,
    headerText: { flex: 1, minWidth: 0, gap: 2 } satisfies ViewStyle,
    title: { color: colors.foreground, fontSize: 14, fontWeight: "600" } satisfies TextStyle,
    muted: { color: colors.foregroundMuted, fontSize: 12 } satisfies TextStyle,
    iconSlot: {
      width: 16,
      height: 16,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    } satisfies ViewStyle,
    commands: { gap: 2, marginHorizontal: -6 } satisfies ViewStyle,
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 28,
      paddingHorizontal: 6,
      borderRadius: 6,
    } satisfies ViewStyle,
    rowActive: { backgroundColor: colors.surface2 } satisfies ViewStyle,
    command: {
      flex: 1,
      minWidth: 0,
      color: colors.foreground,
      fontSize: 12,
      fontFamily: MONO,
    } satisfies TextStyle,
    singleCommand: {
      color: colors.foregroundMuted,
      fontSize: 12,
      lineHeight: 18,
      fontFamily: MONO,
    } satisfies TextStyle,
    duration: {
      color: colors.foregroundMuted,
      fontSize: 12,
      fontVariant: ["tabular-nums"],
      flexShrink: 0,
    } satisfies TextStyle,
    logGroup: { gap: 6 } satisfies ViewStyle,
    logBox: {
      height: LOG_HEIGHT,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface0,
    } satisfies ViewStyle,
    logPad: { paddingHorizontal: 10, paddingVertical: 8 } satisfies ViewStyle,
    log: {
      color: colors.foreground,
      fontSize: 12,
      lineHeight: 18,
      fontFamily: MONO,
    } satisfies TextStyle,
    dismiss: {
      flexShrink: 0,
      height: 28,
      paddingHorizontal: 12,
      justifyContent: "center",
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface1,
    } satisfies ViewStyle,
    dismissActive: { backgroundColor: colors.surface2 } satisfies ViewStyle,
    dismissLabel: { color: colors.foreground, fontSize: 13, fontWeight: "500" } satisfies TextStyle,
    error: { color: colors.statusDanger, fontSize: 12, lineHeight: 18 } satisfies TextStyle,
    explain: { color: colors.foregroundMuted, fontSize: 13, lineHeight: 19 } satisfies TextStyle,
    run: {
      alignSelf: "flex-end",
      height: 28,
      paddingHorizontal: 12,
      justifyContent: "center",
      borderRadius: 6,
      backgroundColor: colors.accent,
    } satisfies ViewStyle,
    runActive: { opacity: 0.85 } satisfies ViewStyle,
    runBusy: { opacity: 0.6 } satisfies ViewStyle,
    runLabel: { color: colors.accentForeground, fontSize: 13, fontWeight: "500" } satisfies TextStyle,
  };
}
