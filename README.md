# Paseo plugins

Plugins for [Paseo](https://paseo.sh). Each plugin lives in its own directory and can be installed independently.

| Plugin                                                                                                                                                                                                | What it adds                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| <img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/time-since/icon.png" alt="" width="24" height="24" align="center"> [time-since](time-since/README.md)                   | Elapsed time since the last chat message, shown above the composer.                                                                                          |
| <img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/setup-monitor/icon.png" alt="" width="24" height="24" align="center"> [setup-monitor](setup-monitor/README.md)          | Live worktree setup progress and logs from a top-bar button.                                                                                                 |
| <img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/workspace-links/icon.png" alt="" width="24" height="24" align="center"> [workspace-links](workspace-links/README.md)    | Quick access to workspace URLs from a JSON file.                                                                                                             |
| <img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/history/icon.png" alt="" width="24" height="24" align="center"> [history](history/README.md)                            | Inspect chat messages, tools, and raw session records from a composer pill.                                                                                  |
| <img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/progress/icon.png" alt="" width="24" height="24" align="center"> [progress](progress/README.md)                         | A live progress dashboard per Paseo workspace, drawn from a file agents write with the Progress tools or the `paseo-progress` command. Paseo 0.16 and later. |
| <img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/playwright-pulse/icon.png" alt="" width="24" height="24" align="center"> [playwright-pulse](playwright-pulse/README.md) | A live dashboard for a worktree's Playwright test run, with each failure's screenshot, video and trace.                                                      |
| <img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/shell-yeah/icon.png" alt="" width="24" height="24" align="center"> [shell-yeah](shell-yeah/README.md)                   | `/sh` runs a command as you, with live output in the chat that the agent sees only if you send it. Commands the agent hands you get a Run button.            |
| <img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/i-charted/icon.png" alt="" width="24" height="24" align="center"> [i-charted](i-charted/README.md)                      | Agents draw line, bar, share and rank charts in their replies.                                                                                               |

## Install

Turn on **Settings → Plugins → Enable plugins** on the Paseo daemon host. Run the install command below for each plugin you want. Each plugin is published to npm as `@stevecastaneda/paseo-<plugin>`. Each one is also in Paseo's plugin registry, so `paseo plugin add stevecastaneda/<plugin>` works too.

Plugin code is trusted and unsandboxed. Server code runs as the daemon user. Client code runs inside Paseo.

## time-since

Composer pill that ticks elapsed time since the last chat message in the agent thread. It sits in the track above the composer.

Shows `4m 12s` for the first five minutes, then `12m` / `4h 12m` with no seconds. Hidden while a turn is running. Press the pill to open a popover with the absolute timestamp.

Open **Time Since Options** in Command Center to customize the clock icon and optional `ago` suffix. See the [plugin README](time-since/README.md) for details.

<img src="time-since/images/composer-pill.png" alt="The Time Since pill reading 3m 11s, between the task count and the diff pill above the message box" width="600">

```bash
paseo plugin add npm:@stevecastaneda/paseo-time-since
```

## setup-monitor

Live view of `worktree.setup` from `paseo.json`. A button in the workspace top bar shows a spinner and elapsed time while setup runs, then a check or an alert. Click it for each command's status, duration and log.

<img src="setup-monitor/images/popover.png" alt="The setup popover while setup runs: install and migrations done, the seed step running with its live log" width="316">

```bash
paseo plugin add npm:@stevecastaneda/paseo-setup-monitor
```

## workspace-links

Browser links for each workspace, supplied by `workspace-links.json` at the workspace root. The Links composer pill and header button open a menu of those URLs. Choose one to launch it, or **Manage links** for the setup panel. **Workspace Links** in Command Center opens that panel too. The panel still has the setup guide and a control to use the composer pill or a header button. That placement is shared by every workspace on the host and survives restarts.

Links open on the **device you're using**: your default browser in the desktop app, or the phone's browser in the mobile app. `localhost` refers to that device too.

See [Workspace Links](workspace-links/README.md) for configuration.

<img src="workspace-links/images/popover.png" alt="The Links popover with seven links, five showing a green running dot, and a copy button on the hovered row" width="280">

```bash
paseo plugin add npm:@stevecastaneda/paseo-workspace-links
```

## history

A composer pill that opens the chat’s saved history: messages, tools, and the raw session records. Supports Codex, Claude Code, OMP, and OpenCode. See [History](history/README.md) for details.

<img src="history/images/1-conversation.png" alt="The History dialog in Conversation view, showing the first turn of a chat" width="400">

```bash
paseo plugin add npm:@stevecastaneda/paseo-history
```

## progress

A live dashboard for long agent jobs, one per Paseo workspace. Agents record tickets, stages, questions, deliverables, and activity with the `paseo-progress` command. The **Progress** panel shows percent done, what's stuck, and questions waiting for you, with a button to copy each answer for your reply. A pill above the message box appears when something needs you.

See [Progress](progress/README.md) for the commands and the launcher setup.

<img src="progress/images/1-panel.png" alt="The Progress panel in Explorer" width="400">

```bash
paseo plugin add npm:@stevecastaneda/paseo-progress
```

## playwright-pulse

A live dashboard for a worktree's Playwright test run. It shows the tests running now and their steps, each failure with its screenshot, video and trace, and the time left. A pill in the workspace header shows the run while it goes. Playwright reports to it through a reporter you add to `playwright.config.ts`.

See [Playwright Pulse](playwright-pulse/README.md) for the reporter setup.

<img src="playwright-pulse/images/1-panel.png" alt="The Pulse panel during a run, with a failure pinned above the tests running now" width="400">

```bash
paseo plugin add npm:@stevecastaneda/paseo-playwright-pulse
```

## shell-yeah

Type `/sh` and a command in the message box to run it yourself, in the agent's folder, with live output in the chat. The agent sees the output only if you press **Send**. Short output goes whole. Long output goes as a summary, plus the full log saved for the agent to search. When an agent needs you to run something, like a login or a publish that needs your 2FA code, the command shows up under its reply with a **Run** button. The card gives it a plain-words title and warns you when it's hard to undo.

See [Shell Yeah](shell-yeah/README.md) for details.

<img src="shell-yeah/images/1-failed.png" alt="A /sh npm test card that failed: colored test output, Exit 1, and Send to Claude" width="600">

```bash
paseo plugin add npm:@stevecastaneda/paseo-shell-yeah
```

## i-charted

Agents draw charts in their replies. Ask about numbers, and a line, bar, share or rank chart appears in the chat with the answer. Hover or tap to see the values. The plugin adds a short note to your agents' instructions that says when a chart helps and how to write one.

See [I Charted](i-charted/README.md) for details.

<img src="i-charted/images/1-line-and-bars.png" alt="A reply with a line chart of signups per week and a bar chart of revenue by plan" width="600">

```bash
paseo plugin add npm:@stevecastaneda/paseo-i-charted
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to run a plugin from your own copy and to release one.
