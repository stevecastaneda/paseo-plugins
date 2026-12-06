import type { PluginButtonContentProps, PluginButtonIconProps, PluginButtonRegistration, PluginClientContext, PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import React, { useEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { type AttentionResult, getAttention } from "../shared/rpc";
import { isIdle, type Pill, pillFor } from "./pill-state";
import { observeDirectory, type PaseoAgentUpdate, type PaseoWorkspaceUpdate } from "./directory";
import { IconSwap } from "./motion";
import { Spinner } from "./spinner";
import { messagesFor, resolveLocale } from "./i18n";
import { ProgressLanguageProvider, useProgressLanguage } from "./language";
import { AttentionPopover } from "./pill-popover";

export const PILL_POLL_MS = 5_000;
// A worktree with nothing going on (no file, or a closed run with nothing
// waiting) is checked on every 6th poll, 30 seconds. Its agents' updates
// still trigger a check, at most once a poll interval.
export const IDLE_POLL_EVERY = 6;

export function progressPanel(): { id: "progress"; location: "explorer" } {
  return { id: "progress", location: "explorer" };
}

type Workspace = { id: string; workspaceDirectory?: string; projectRootPath: string; status?: string };

function directoryOf(workspace: Workspace): string {
  return workspace.workspaceDirectory ?? workspace.projectRootPath;
}

// A pill above the message box for every agent whose workspace has something
// to show; pill-state.ts decides what. Questions or something stuck open a
// popover with the questions, their Copy buttons and a way into the panel.
// The other pills open the panel, and return when it is hidden or closed.
export function contributePills(client: PluginClientContext) {
  const workspaces = new Map<string, string>();
  // The last report per workspace; pillFor turns it into what the pill shows.
  const reports = new Map<string, AttentionResult>();
  const running = new Set<string>();
  let locale = resolveLocale("system");
  const phone = Platform.OS !== "web";
  const layouts = new Map<string, { layout: PluginWorkspaceLayout; stop: () => void }>();
  const pillOf = (workspaceId: string) => {
    const state = layouts.get(workspaceId)?.layout.get();
    // Hidden Explorer tabs remain in `tabs`; only a visible pane's active tab
    // means the panel is showing. Progress uses the runtime ID `progress`.
    const panelVisible = state?.panes.some((pane) =>
      state.tabs.some((tab) => tab.id === pane.activeTabId && tab.panelId === "progress/progress"),
    ) ?? false;
    return pillFor(reports.get(workspaceId), { phone, panelVisible, running: running.has(workspaceId) }, messagesFor(locale));
  };
  const listeners = new Set<() => void>();
  const pills = new Map<string, { workspaceId: string; label: string; title: string; mode: Pill["mode"]; pill: PluginButtonRegistration }>();
  const pending = new Set<string>();
  // Polls left before an idle workspace is checked again, and when each was last checked.
  const idleWait = new Map<string, number>();
  const checkedAt = new Map<string, number>();
  let agents: Array<{ id: string; workspaceId?: string | null }> = [];
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // The rule doesn't count <LocalizedPillIcon />, which closes over this scope, as a use of it.
  // oxlint-disable-next-line unicorn/consistent-function-scoping
  function PillIcon(props: PluginButtonIconProps) {
    return (
      <ProgressLanguageProvider>
        <LocalizedPillIcon {...props} />
      </ProgressLanguageProvider>
    );
  }

  function LocalizedPillIcon(props: PluginButtonIconProps) {
    const language = useProgressLanguage();
    useEffect(() => {
      if (stopped || locale === language.locale) return;
      locale = language.locale;
      publish();
    }, [language.locale]);
    const icon = useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      () => pillOf(props.workspaceId)?.icon ?? "checklist",
    );
    return (
      <IconSwap swapKey={icon} size={props.size}>
        {icon === "stuck" ? (
          <Icon name="OctagonAlert" size={props.size} color={props.theme.colors.statusDanger} />
        ) : icon === "questions" ? (
          <Icon name="MessageCircleQuestion" size={props.size} color={props.color} />
        ) : icon === "working" ? (
          <Spinner color={props.color} size={props.size} />
        ) : (
          <Icon name="ListChecks" size={props.size} color={props.color} />
        )}
      </IconSwap>
    );
  }

  const panel = progressPanel();
  const openPanel = (workspaceId: string) => {
    client.openPanel(panel.id, { workspaceId, location: panel.location });
  };

  const buttonFor = (workspaceId: string, mode: Pill["mode"], label: string) =>
    mode === "attention"
      ? { title: messagesFor(locale).needsYou, icon: PillIcon, label, behavior: { kind: "popover" as const, Content: PillContent } }
      : { title: messagesFor(locale).openProgress, icon: PillIcon, label, behavior: { kind: "action" as const, onPress: () => openPanel(workspaceId) } };

  function PillContent(props: PluginButtonContentProps) {
    return (
      <ProgressLanguageProvider>
        <AttentionPopover {...props} openPanel={() => openPanel(props.workspaceId)} />
      </ProgressLanguageProvider>
    );
  }

  // One client-local layout subscription per watched workspace, shared by its
  // agents. Native phones keep their entry regardless of panel visibility.
  const syncLayouts = () => {
    const wanted = phone ? new Set<string>() : watched();
    for (const [id, entry] of layouts) {
      if (!wanted.has(id)) {
        entry.stop();
        layouts.delete(id);
      }
    }
    for (const id of wanted) {
      if (layouts.has(id)) continue;
      const layout = client.workspaceLayout(id);
      const stop = layout.subscribe(() => {
        redrawIcons();
        publish();
      });
      layouts.set(id, { layout, stop });
    }
  };
  const publish = () => {
    if (stopped) return;
    syncLayouts();
    const seen = new Set<string>();
    for (const agent of agents) {
      const workspaceId = agent.workspaceId;
      if (!workspaceId) continue;
      const wanted = pillOf(workspaceId);
      if (!wanted) continue;
      const { mode, label } = wanted;
      const title = mode === "attention" ? messagesFor(locale).needsYou : messagesFor(locale).openProgress;
      seen.add(agent.id);
      const existing = pills.get(agent.id);
      if (existing && existing.workspaceId !== workspaceId) {
        existing.pill.remove();
        pills.delete(agent.id);
      }
      const entry = pills.get(agent.id);
      if (!entry) {
        const pill = client.addComposerPill({ id: "progress-attention", workspaceId, agentId: agent.id, button: buttonFor(workspaceId, mode, label) });
        pills.set(agent.id, { workspaceId, title, label, mode, pill });
      } else if (entry.mode !== mode) {
        entry.pill.update(buttonFor(workspaceId, mode, label));
        Object.assign(entry, { mode, label, title });
      } else if (entry.label !== label || entry.title !== title) {
        entry.pill.update({ label, title });
        Object.assign(entry, { label, title });
      }
    }
    for (const [agentId, entry] of pills) {
      if (!seen.has(agentId)) {
        entry.pill.remove();
        pills.delete(agentId);
      }
    }
  };

  const redrawIcons = () => {
    for (const listener of listeners) listener();
  };
  const setReport = (workspaceId: string, next: AttentionResult | undefined) => {
    if (next) reports.set(workspaceId, next);
    else reports.delete(workspaceId);
    redrawIcons();
  };
  const setRunning = (workspace: Workspace) => {
    const isRunning = workspace.status === "running";
    if (running.has(workspace.id) === isRunning) return;
    if (isRunning) running.add(workspace.id);
    else running.delete(workspace.id);
    redrawIcons();
  };

  // Only workspaces with an agent can show a pill, so only those are read.
  const refresh = async (workspaceId: string) => {
    const directory = workspaces.get(workspaceId);
    if (stopped || !directory || pending.has(workspaceId)) return;
    pending.add(workspaceId);
    checkedAt.set(workspaceId, Date.now());
    try {
      const result = await client.rpc(getAttention, { workspaceId, workspaceDirectory: directory });
      if (stopped || workspaces.get(workspaceId) !== directory) return;
      setReport(workspaceId, result);
      if (isIdle(result)) idleWait.set(workspaceId, IDLE_POLL_EVERY - 1);
      else idleWait.delete(workspaceId);
      publish();
    } catch {
      /* Try again on the next poll. */
    } finally {
      pending.delete(workspaceId);
    }
  };
  const watched = () => new Set(agents.flatMap((agent) => (agent.workspaceId && workspaces.has(agent.workspaceId) ? [agent.workspaceId] : [])));
  const due = (workspaceId: string) => {
    const wait = idleWait.get(workspaceId);
    if (!wait) return true;
    idleWait.set(workspaceId, wait - 1);
    return false;
  };
  // An agent update can mean a new run; check soon, but not on every update.
  const nudge = (workspaceId: string) => {
    if (Date.now() - (checkedAt.get(workspaceId) ?? 0) >= PILL_POLL_MS) void refresh(workspaceId);
  };
  // The next poll doesn't wait on this one: a slow worktree can't hold up every pill.
  // `pending` already stops a second check of the same worktree overlapping.
  const sync = () => {
    for (const workspaceId of [...watched()].filter(due)) void refresh(workspaceId);
    if (!stopped) timer = setTimeout(sync, PILL_POLL_MS);
  };
  const forget = (workspaceId: string) => {
    workspaces.delete(workspaceId);
    idleWait.delete(workspaceId);
    checkedAt.delete(workspaceId);
    running.delete(workspaceId);
    setReport(workspaceId, undefined);
  };

  const stopWorkspaces = observeDirectory({
    list: (options) => client.paseo.workspaces.list(options),
    select: (message) => (message.type === "workspace_update" ? message.payload : undefined),
    snapshot: (entries) => {
      const next = new Map((entries as Workspace[]).map((workspace) => [workspace.id, directoryOf(workspace)]));
      for (const id of Array.from(workspaces.keys())) if (!next.has(id)) forget(id);
      for (const workspace of entries as Workspace[]) setRunning(workspace);
      const hasAgent = new Set(agents.map((agent) => agent.workspaceId));
      for (const [id, directory] of next) {
        if (workspaces.get(id) !== directory) {
          workspaces.set(id, directory);
          if (hasAgent.has(id)) void refresh(id);
        }
      }
      publish();
    },
    update: (update: PaseoWorkspaceUpdate) => {
      if (update.kind === "remove") forget(update.id);
      else {
        setRunning(update.workspace as Workspace);
        const directory = directoryOf(update.workspace as Workspace);
        if (workspaces.get(update.workspace.id) !== directory) {
          workspaces.set(update.workspace.id, directory);
          if (agents.some((agent) => agent.workspaceId === update.workspace.id)) void refresh(update.workspace.id);
        }
      }
      publish();
    },
  });
  const stopAgents = observeDirectory({
    list: (options) => client.paseo.agents.list({ ...options, filter: { includeArchived: false } }),
    select: (message) => (message.type === "agent_update" ? message.payload : undefined),
    snapshot: (entries) => {
      agents = entries.map(({ agent }) => agent);
      for (const id of watched()) if (!reports.has(id)) void refresh(id);
      publish();
    },
    update: (update: PaseoAgentUpdate) => {
      const id = update.kind === "remove" ? update.agentId : update.agent.id;
      agents = agents.filter((agent) => agent.id !== id);
      if (update.kind !== "remove") {
        agents.push(update.agent);
        if (update.agent.workspaceId && workspaces.has(update.agent.workspaceId)) nudge(update.agent.workspaceId);
      }
      publish();
    },
  });
  timer = setTimeout(sync, PILL_POLL_MS);

  return () => {
    stopped = true;
    stopWorkspaces();
    stopAgents();
    for (const entry of layouts.values()) entry.stop();
    layouts.clear();
    if (timer) clearTimeout(timer);
    for (const { pill } of pills.values()) pill.remove();
    pills.clear();
    listeners.clear();
  };
}
