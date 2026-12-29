<img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/progress/icon.png" alt="" width="64" height="64">

# Progress

A plugin for Paseo 0.19.1 and later that gives each Paseo workspace a live progress dashboard. Agents record progress with the Progress tools Paseo hands them, or with the `paseo-progress` command. Each change adds one line to the worktree's progress file. That file lives outside the repo, so git never sees it. The **Progress** panel draws the dashboard from that file and updates by itself.

<img src="images/1-panel.png" alt="The Progress panel in Explorer" width="440">

The dashboard shows:

- the run's title, a headline ("2 of 4 tickets done, 5 questions waiting for you, 1 stuck"), a one-line "now" ticker, and when it was last updated
- a "possibly stale" warning after 15 minutes with no update while tickets remain, unless Paseo shows an agent in the workspace, or an agent on a working ticket, still running, and never once every ticket is done or skipped or the run is finished. Working items spin while an agent in the worktree or one of the ticket's own agents is running, hold still with a dot when they all stop, and switch to a pulsing amber warning after 15 minutes with no update. A ticket's own agents are every agent that added or updated it, progress reports included, so a lead's note on a helper's ticket doesn't stop it. A helper in another worktree counts only once its updates land in this worktree's progress file, which means it runs `paseo-progress` from inside this worktree with this workspace's `PASEO_WORKSPACE_ID`. A helper that uses the Progress tools in its own worktree writes to that worktree's dashboard instead
- percent done, and a bar with one segment per ticket. Every ticket counts the same, and skipped ones don't count. A ticket that isn't done yet counts with the share its job reports done (`--progress`), which fills its segment solid from the left
- **Stuck:** blocked tickets, and blockers the agent flags
- **Tickets:** status, and the working ticket's stage. A ticket whose job reports its own progress, like a training run, shows the percent with a slim bar and the job's own line (like "Step 26000/36400") under its title. A ticket that waits for another (`--waits-for T03`) shows "Waits for Ticket 03" under its title until that one is done; waiting is the order of work, so it never counts as stuck, even if the agent also marked it blocked. Press a ticket for its story in a dialog. A summary on top shows its status and stage, its job's percent when it reports one (large, with a full-width bar, the job's own line and when it last reported), the agent's latest status line while it's working, and the agent on it. Tabs below hold the rest, each only when it has something: the ticket's write-up when it has a `--source` file (press **Preview** to read it), a timeline of its stages and statuses with when each began, and the activity, questions and deliverables that belong to it. The agent on a ticket shows by its chat title; pressing it opens that chat. Items tagged with `--ticket` belong exactly; older, untagged ones are matched by when they happened and marked "by time"
- **Questions:** each with a permanent reference (Q1, Q2, ...), lettered options, and the option the agent recommends. You pick what the agent does while you decide in Paseo's Settings (Settings, Plugins, Progress, Settings). **Stop**: it stops all work until you answer. **Work around**, the default: it holds what your answer affects and keeps working on the rest. **Keep building**: it builds its recommendation and changes course if you pick another, except for big questions, which wait. A question is big when building ahead would send something off your computer, when the answer sets something people or programs outside the repo rely on, or when most of the remaining work would be built on it. Each open question shows what the agent is doing: "Agent stopped until you answer", "Waiting for you" (with the reason when it's big), or "Building with B: <its label>". Press a question to open it in a dialog, then press the up-arrow send button on choice B to send `Q2 B` to the agent that asked. An agent in the middle of a turn gets it right away. To have answers wait for the turn to end instead, pick **Wait** under Answers in Settings. A waiting answer shows on its question and in Paseo's queue above the message box, where you can send it now, edit it or cancel it like a message you queued yourself. The copy button beside the send button copies `Q2 (title): B` for your own reply. When none of the choices fits, write your own answer in the field under them. Lists continue by themselves: Enter adds the next item, Enter on an empty one ends the list, and Tab and Shift+Tab move an item in and out. Cmd+Enter or Ctrl+Enter sends. When the agent can't be reached from this workspace, such as a question asked outside Paseo, you can only copy. Files and links the agent attached (`--file`) open like deliverables: images, videos, PDFs and text files preview in Paseo (with **Back** to the question), a folder lists its files there, links open in Paseo's browser, audio files open in their default app, and any other file copies its path. From the pill's popover, the preview opens over the popover, which stays open so you can go back to it. Answers stay listed under the same reference.
- **Activity**, **Answered** questions and **Deliverables** (press one to open it), sharing one card with a tab for each; the panel remembers the tab you picked. Each shows the newest 10, with **Show 10 older** below

<img src="images/2-ticket.png" alt="A ticket's story: its status, the agent on it, and its timeline" width="400"> <img src="images/3-question.png" alt="A question waiting for an answer, with lettered options, the agent's recommendation, and send and copy buttons" width="400">

<img src="images/5-settings.png" alt="Progress settings in Paseo: Questions set to Work around, Language set to System, the Agent Skills section with View skill, and Agent tools showing Paseo tools off with how to turn them on" width="600">

The panel lives in Explorer, beside the agent chat, so you can watch both. Open it from Command Center with **Open Progress**. The cog at the top right of the panel opens the plugin's Settings. After an update, the panel shows what's new once, including any versions you skipped. When questions are waiting or something is stuck, a pill above the message box says so, for example `3 questions`. With something stuck too, it shortens to `3Q · 1 stuck` to fit. Pressing it opens a popover with an open question, its choices and their Send and Copy buttons, and what is stuck, so you can answer without leaving the chat. With more than one question, the arrows beside **Question 1 of 3** step through them. After you send an answer, the popover stays open on the next question still waiting for one, and closes once none is left. After you copy one, it closes so you can paste, and opens on the next question the next time. **Open Progress** at the bottom opens the panel in Explorer.

<img src="images/4-pill.png" alt="The pill above the message box, showing two questions waiting" width="600">

On phones, Progress opens in Explorer too. In Paseo's iPhone and Android apps, the pill stays above the message box while a run is open, so there's always a way in. SVG files, videos and PDFs preview on desktop and in Paseo's web app. On phones, videos and PDFs open on the daemon host, and an SVG file copies its path. A PDF in the Deliverables tab also has a button beside Copy that opens it in a Paseo tab, which is where it shows on an iPhone or iPad.

While a run is open and nothing is waiting on you, the pill reads **Progress** whenever the panel is out of sight. Pressing it opens the panel. The pill goes away while the panel is on screen and comes back when you close Explorer or switch to another tab. This works in the desktop app and in a web browser, a phone's browser included. Its icon spins while tickets are left and an agent in the worktree, or an agent on a working ticket, is running, and shows a checklist otherwise. Questions and stuck items take the pill over whether the panel is on screen or not. Once the run finishes with nothing waiting, there's no pill. It doesn't open the panel by itself because Paseo switches to a workspace to open its panel, which would pull you away from whatever you're looking at.

## Install

```sh
paseo plugin add npm:@stevecastaneda/paseo-progress
```

Or from Paseo's plugin registry: `paseo plugin add stevecastaneda/progress`.

Enable plugins under **Settings → Plugins** on the Paseo host. You need Node.js 22.18 or later on the daemon host.

You can skip the command: turn on Paseo tools and agents get the Progress tools instead. See [Agent tools](#agent-tools). The command is still worth installing as a fallback, because agents in a chat that started before you turned the setting on, or in a reply that was running while the plugin reloaded, don't have the tools.

To install the `paseo-progress` command agents run, open **Progress** from Command Center and press **Install command** in the banner. It adds one file, `~/.local/bin/paseo-progress`, on the machine running the Paseo daemon, and the banner disappears once agents can run it. On Windows it also adds `paseo-progress.cmd` next to it, because PowerShell and cmd only run files with an extension like `.cmd`. The plugin writes nothing until you press it, and it never replaces a file something else put at that path.

To install from a terminal instead:

```sh
dir="$(paseo plugin ls progress --json | node -pe 'JSON.parse(require("fs").readFileSync(0))[0].path')"
node "$([ -f "$dir/dist/server/cli.js" ] && echo "$dir/dist/server/cli.js" || echo "$dir/server/cli.ts")" install-launcher
```

If `paseo` isn't on your `PATH`, use `/Applications/Paseo.app/Contents/Resources/bin/paseo`. The command doesn't name a plugin folder: each run asks Paseo (`paseo plugin ls`) which copy of the plugin it is running and runs that copy, so it keeps working after updates and `npm run dev` switches. The npm package carries the command as one JavaScript file in `dist/`, built with esbuild when publishing, because Node won't run TypeScript from `node_modules`. That file includes zod (MIT), so installing the plugin downloads no other packages.

The command, and **Install skill** in the panel, look for Paseo's own command in this order:

1. `PASEO_BIN`, if you set it.
2. `PASEO_CLI`, which Paseo sets for the agents it starts.
3. `paseo` on your `PATH`.
4. The app's default install: `/Applications/Paseo.app/Contents/Resources/bin/paseo` on macOS, `%LOCALAPPDATA%\Programs\Paseo\resources\bin\paseo.cmd` on Windows.

Setting `PASEO_PROGRESS_PLUGIN_DIR` to a plugin folder makes the command run that copy without asking Paseo. Use it only for testing, because an installed plugin's folder changes with every update.

## Language

Progress comes in English, Korean, Simplified Chinese, Spanish and Traditional Chinese. To pick one, open the cog in the Progress panel and choose **Display → Language**. **System** follows each device's language and falls back to English for unsupported languages.

The choice is saved on the Paseo host, so every device connected to it shows the same language. Progress can't follow Paseo's own language setting, because Paseo doesn't share it with plugins. Open dialogs and pills switch as soon as you change it. The **Progress** name and its **Open Progress** and **Settings** entries stay in English.

Progress translates its own labels, not what agents write. Titles, questions, choices, stages, notes, item labels like `Ticket`, file paths and release notes stay as written, and so do error messages from the host. The `paseo-progress` command and the reply you copy for an agent stay in English too.

## Where progress is kept

Each worktree's progress lives outside the repo, in its own folder under `~/.local/state/paseo-progress/` on the daemon host. There's nothing to set up and nothing to hide: git never sees these files, and the plugin never edits a `.gitignore` or git's exclude file. The panel's empty state shows the exact path.

Paseo can open several workspaces on one folder, and each one gets its own dashboard. They share the folder's progress file. Each line names the workspace that wrote it, so a run started in one workspace never shows in another. A run recorded before Progress 1.17.0 belongs to no workspace, so it shows in every workspace on its folder. When an agent in one workspace records on that run, that workspace carries it on and the others stop showing it. A finished run stops showing as soon as any workspace on the folder records something of its own.

### Saving run history to the repo

If you want to keep runs, at the bottom of the panel press **Save to repo…** and pick a folder (or name a new one). From then on, each run is saved as its own file there, like `history/20261001-064512-export-feature.jsonl`, and updated as the run goes. Commit them like any other file. One file per run means two branches never write the same file, so merges don't conflict. The lock never goes there.

The choice covers every worktree of the repo and is kept in the repo's local git config (`paseo-progress.saveRuns`), which nothing commits. **Change…** picks another folder for future runs; **Stop saving** turns it off. Files already saved are never moved or deleted.

### Upgrading from 0.1.x

Versions before 0.2.0 kept progress in `.scratch/` in each worktree. From 1.14.1, Progress never reads, moves or changes the files those versions left there, so such a run no longer shows in the panel. The file stays where it is. Versions 0.2.0 to 1.14.0 moved such a run outside the repo the first time they opened the worktree.

## Agent tools

Progress hands agents a tool for each common command, so recording progress needs nothing installed and every update names the agent that sent it. Paseo only gives plugin tools to agents while **Settings → your host → Agents → Enable Paseo tools** is on. It's off by default, and turning it on also gives agents Paseo's own tools for starting, messaging and stopping other agents. Progress never changes the setting. Once it's on, start a new chat or reload one to give it the tools.

| Tool                       | Does what this command does                                               |
| -------------------------- | ------------------------------------------------------------------------- |
| `progress_show`            | `show`                                                                    |
| `progress_start`           | `start`                                                                   |
| `progress_ticket_add`      | `ticket add`                                                              |
| `progress_ticket_update`   | `ticket update`                                                           |
| `progress_question_ask`    | `question ask`                                                            |
| `progress_question_answer` | `question answer`                                                         |
| `progress_deliverable_add` | `deliverable add`                                                         |
| `progress_activity_add`    | `activity add`                                                            |
| `progress_ticker`          | `ticker set`                                                              |
| `progress_finish`          | `finish`                                                                  |
| `paseo_progress`           | Any command, given as the list of words you'd type after `paseo-progress` |

Progress also adds a short note to each chat's instructions saying when to keep the dashboard: for a job of more than about five steps or 30 minutes, or one that makes files for you to look at, and not for answers, lookups or small edits. Only chats that get the tools get the note, so it needs **Enable Paseo tools** on. Helpers hidden from your tabs don't get it, and neither do ZCode chats, because ZCode won't open a chat with added instructions.

Each tool runs the command inside the plugin, so it checks the same things and answers with the same words. Statuses and deliverable kinds are listed in the tool, so an agent can't send one the command doesn't know. Paths are relative to the agent's folder, like the command run there. Claude Code shows them as `mcp__paseo__progress_show` and so on, and holds them back until the agent searches for them. The skill tells agents to search.

In the chat, a Progress tool call shows as one line of what it recorded, like "Added T01: Export button (30m)", beside the Progress icon. While the call runs, the line says what the tool is doing, like "Adding ticket…". A failed call shows its error in red. Tap the line to see everything the tool returned, such as the dashboard text from `progress_show`.

<img src="images/6-chat-rows.png" alt="A chat with Progress tool calls as single lines: a started run, two added tickets, a failed update in red, and the dashboard text opened below Read the dashboard" width="600">

**Agent tools** in Progress settings shows whether the setting is on and, while it's off, how to turn it on. A new worktree's empty panel says the same.

<img src="images/7-empty-tools-note.png" alt="An empty Progress panel with the paseo-progress command example and a note on turning on Paseo tools" width="440">

While it's on, the banner stops asking you to install the command and only offers it as a fallback. Reloading the plugin takes the tools away from a reply that's already running. Paseo gives them back before the chat's next message, and until then the skill has agents use the command.

## Agent skill

The plugin ships an agent skill, `paseo-progress`, that tells agents when to run each command during a multi-ticket job: set up the run, move tickets through their stages, ask questions, and finish. It has agents use the Progress tools when they have them and the command otherwise, stays short, and leaves the details to `paseo-progress --help`. Press **Install skill** in the Progress panel. It copies `paseo-progress` into `~/.agents/skills` (Codex, Gemini CLI and newer Antigravity), `~/.claude/skills` (Claude Code) and `~/.gemini/config/skills` (Antigravity), the folders Paseo installs its own skills into. Each copy is a plain folder, so Antigravity loads it on Windows too, with no admin rights or Developer Mode. A copy Progress made holds a `.installed-by-paseo-progress` file. When a plugin update changes the skill, Progress rewrites those copies as it starts. If it can't, the button changes to **Update skill**. Delete the `.installed-by-paseo-progress` file to keep a copy as your own, and Progress leaves it alone. It never replaces a skill folder it didn't make, or a link to a skills folder outside the plugin; it skips them. To read what agents get, open **View skill** under Agent Skills in Progress settings.

From a terminal instead:

```sh
skill="$(paseo plugin ls progress --json | node -pe 'JSON.parse(require("fs").readFileSync(0))[0].path')/skills/paseo-progress"
for dir in ~/.agents/skills ~/.claude/skills ~/.gemini/config/skills; do mkdir -p "$dir" && cp -R "$skill" "$dir/"; done
```

Copies made this way have no `.installed-by-paseo-progress` file, so Progress counts them as yours and doesn't update them. Run the commands again after an update that changes the skill.

## Recording progress

Run `paseo-progress --help` for every command, and `paseo-progress <command> --help` for one. Commands find the worktree root from the current directory. They record on the dashboard of the Paseo workspace they run in. Paseo sets `PASEO_WORKSPACE_ID` in every agent's shell and every workspace terminal. A Claude Code subagent that works in its own checkout under `.claude/worktrees/` records on the dashboard of the worktree its Paseo agent runs in.

```sh
paseo-progress start "Loan Options snapshots" --subtitle "4 tickets"
paseo-progress ticket add "Ticket 01: Saved table" \
  --source specs/01-saved-table.md                                     # Added T01
paseo-progress ticket update T01 --status working --stage Build
paseo-progress ticket update T01 --stage Fixes
paseo-progress ticket update T01 --status done
paseo-progress question ask "Row spacing" "Even out the card spacing?" \
  --option "A=Even it out | Cards look balanced" \
  --option "B=Leave it | No change" \
  --recommend A --raised-by "Ticket 01 design review"                   # Asked Q1
paseo-progress question answer Q1 A --words "Even it out."
paseo-progress deliverable add "Browser check screenshots" .scratch/shots/ --ticket T01
paseo-progress activity add "Saved table matches the design now." --ticket T01
paseo-progress ticker set "Running the browser check"
paseo-progress stuck set "Staging is down" --ticket T01                 # Flagged S1
paseo-progress show
paseo-progress finish "Snapshots ship for all four tables"
```

- Statuses are `not_started`, `working`, `blocked`, `done`, and `skipped`. Skipped tickets leave the percent.
- `ticket add` and `ticket update` take an optional `--source <path or link>[=<label>]`: where the ticket is written up, like its spec file or issue. It shows under the ticket's status in its dialog and opens like a deliverable. `--source ""` clears it. Tickets without one are fine.
- A long job can report how far it is on its ticket: `ticket update T07 --progress 73 --detail "Step 26000/36400"`. `--progress` is a percent from 0 to 100 or a count like `26000/36400`. `--detail` is one line about where the job is; line breaks become spaces, and it's cut at 200 characters. `""` clears each one, and both go away once the ticket is done or skipped. A job can report every minute: reports stay out of the ticket's timeline, and a report replaces the same agent's previous one while only reports and ticker lines were recorded in between, so the file doesn't fill up. Put the percent there rather than in `ticker set`, or it shows twice.
- Progress doesn't track estimates or time left. `--estimate` and `--eta`, from versions before 1.24.0, still run but change nothing, and the command says so.
- `question ask` needs `--recommend`, the agent's pick. The question dialog tags that option "Recommended". Its output tells the agent the question mode and what to do until the answer. `--big "<why>"` marks a big question, which waits for the answer even in Keep building. `start` and `show` also print the mode.
- Paseo keeps the question mode in its own settings, which only the plugin's server can read, so the server copies it to `~/.local/state/paseo-progress/settings.json` for the command. Without that file, for example while the plugin is off, the command uses Work around.
- Deliverable paths are stored relative to the worktree root. Web links open in Paseo's browser. Pressing an image (PNG, JPEG, GIF, WebP, up to 10 MB) or text deliverable (Markdown, text, logs, JSON, YAML, CSV; the first 256 KB) previews it in a dialog inside Paseo, which also works from a phone. Markdown shows formatted, with links and images relative to the file's own folder; **Open** there opens the file in its default app. **Open** shows only when the computer running Paseo can open files. A Linux server with no desktop can't, so there a file Paseo can't preview copies its path and says why. From another computer, in the desktop or web app connected to the daemon, the button reads **Download** instead and saves the file to the computer you're on, up to 200 MB, even when the computer running Paseo can't open files. In the phone apps, **Open** still opens the file on the computer running Paseo. The desktop app tells the two computers apart by name and by the round trip to the daemon, so two computers with the same name still count as different over Paseo's relay. A browser has no computer name, so a browser on another computer with a fast direct link to the daemon (40 ms or less, like the same home network) counts as the daemon's computer, and the button stays **Open**. The desktop app compares names, so it doesn't have this gap. A video (MP4, MOV, WebM, up to 200 MB) plays in the same dialog in the desktop app, and a PDF (up to 100 MB) shows there too. When there are several files, **Previous** and **Next** step through them, and so do the left and right arrow keys. Pressing a folder lists its files in the same dialog. Press a file to preview it, or a folder inside to list that one, and **Back** returns to the list. Pressing an audio file opens it with its default app on the machine running the Paseo daemon, or downloads it in the desktop or web app on another computer. Pressing an HTML page opens it in a Paseo tab with Paseo's own preview, on desktop and on phones, never in your browser. The preview runs the page's own scripts but loads nothing from the web, so a report needs its CSS and images inside the file. Progress hands no other file or folder to a default app, because a script or an app would run, so pressing one copies its path. On macOS, **Open** sends text files to your default browser. Previews and **Open** work only for recorded deliverables inside the worktree; for any other file the path is copied. An HTML page or PDF opens in a Paseo tab from the path the agent recorded. The copy icon on each row copies the path.
- Several agents can share one run. When another session adds a ticket, each agent sees it at the end of its next command's output (and in `show`), and the skill has it work that ticket in order after its current one. An agent only hears about tickets added since its own last update in the run, and only once.
- Subagents record their own progress. A Claude Code subagent can call the Progress tools too, and its updates carry its parent chat's agent id. An agent waiting on background subagents shows as idle, so only the subagents' updates show the work is still going. The skill has the agent give each subagent its ticket id, and the subagent records its stages and a ticker line on the agent's dashboard.
- `start` begins a fresh dashboard. Earlier runs stay in the file. Question references stay unique across runs.
- `finish "<outcome>"` closes the run once every ticket is done or skipped, no question is open, and nothing is flagged stuck; otherwise it says what is left. The run stays on the dashboard, marked Finished with its outcome, and takes no more updates, so the next agent in the worktree starts a new run instead of adding to it.

## The progress file

The progress file, `progress.jsonl`, holds one JSON event per line, each with a version (`v`), a UTC timestamp (`ts`) from the real clock, and a `type`. Events written by a Paseo agent also carry its agent id (`by`). Changes are appended, so you can read or diff the history. The exceptions are progress reports (a `ticket.update` with only `progress` and `detail`) and ticker lines, which only ever show their latest: while only reports and ticker lines of the same workspace follow the last one for the same ticket, or the last ticker line, a new one replaces that line instead of adding one. Other workspaces' lines in between don't count. A report keeps the fields only the old one set. A half-written last line is ignored. Other bad lines are skipped and listed in a small notice in the panel while the rest still renders. A lock keeps two commands from writing at once or handing out the same id.

## Limitations

- An agent hears about tickets other sessions added only when it next runs `paseo-progress`. One in the middle of a long step finds out when that step ends.
- Nothing updates unless the agent records it, with a Progress tool or `paseo-progress`. Agents need the skill, and an agent that skips it leaves the dashboard behind.
- Agents get the Progress tools only with Paseo tools turned on for the host. The setting also lets agents start, message and stop other agents, so Progress leaves it to you.
- An agent waiting on background subagents counts as idle. If those subagents record nothing, the dashboard shows "possibly stale" after 15 minutes while they're still working.
- The command runs on the machine that hosts the Paseo daemon, and it needs Node.js 22.18 or later there.
- Each Paseo workspace keeps its own dashboard. There's no view across workspaces.
- `paseo-progress` run from a shell outside Paseo belongs to no workspace. It records on the folder's dashboard, which a workspace stops showing once one of its agents records something.
- A question asked before 1.17.0 in a run two workspaces shared shows only in the workspace that carries the run on. An answer sent from there doesn't reach an agent in the other workspace, so answer that agent in its own chat.
- Progress folders outside the repo stay behind when a worktree is deleted. They're small, and you can delete them from `~/.local/state/paseo-progress/`.
- Paseo can't open a panel without switching you to its workspace. So an open run shows a "Progress" pill while the panel is out of sight, and you open the panel yourself.
- Paseo's iPhone and Android apps don't let Progress tell whether its panel is on screen, so there the "Progress" pill stays while a run is open, even with the panel showing.
- Pills check busy worktrees every 5 seconds and quiet ones every 30. In a quiet worktree, a new question can take up to half a minute to show.
- Previews cover images up to 10 MB, videos up to 200 MB and PDFs up to 100 MB (desktop and web apps only), the first 256 KB of a text file, and the first 500 items in a folder. The folder list leaves out hidden files. Audio files open in their default app on the computer running Paseo, or download in the desktop or web app on another computer. Other files copy their path. A video the app can't decode shows the player's error, and **Open** still works.
- Sending right away joins a running turn on providers that can take a message mid-turn, like Claude Code and Codex. On others it interrupts the turn, as sending from the message box can. Either way, an answer waits while the agent is asking you for a permission.
- An answer that waits doesn't reach an agent in Keep building before its turn ends, so it may build further on its own pick. **Send right away** changes its course sooner.
- Progress doesn't see what you do with a waiting answer above the message box. If you cancel or edit it there, its question still shows it as waiting, and as sent once the turn ends. To send it after all, press the choice again.
- Another answer goes out after a waiting one, so the agent reads the latest last. After you press **Stop**, a waiting answer goes out with your next message, or when you press **Send now** above the message box.
- A half-written answer is kept until the app reloads.
- On phones, a list continues on Enter, but there are no keys to move an item in or out. The question stays open until the agent records the answer.
- Stale warnings use the daemon host's clock.

## Changelog

### 1.24.1

- [Fixed] **Progress waits for you to select a file.** Opening a screenshot no longer loads the next file in the gallery. A ticket now shows its write-up’s path before you press **Preview** to read it. This keeps an agent from making your Paseo client fetch a private file just by listing it beside another file or attaching it to a ticket.
- [Fixed] **Recorded answers say who recorded them.** An agent could record a choice before you replied and Progress would label it “Your answer.” The question dialog now attributes the choice and notes to the agent.
- [Improved] **Agents know what happens when they add a local file.** The tool description and agent instructions now explain that Progress records the path and metadata in your local history without uploading or publishing the file. Your Paseo client requests the contents separately for preview.

### 1.24.0

- [Improved] **Progress no longer tracks time.** Estimates, time worked, time left and how long each stage took were often wrong, so they're gone from the panel, the ticket dialog and `show`. The panel now says "33% done", and every ticket counts the same toward that percent. A long job still reports its own percent.
- [Improved] **Stuck means blocked.** A working ticket no longer turns stuck because it ran past an estimate. Only blocked tickets and blockers the agent flags do. The "possibly stale" warning still shows after 15 minutes with no update while no agent is running.
- [Improved] **Agents don't write estimates.** The commands, tools and skill no longer ask for `--estimate` or `--eta`. An agent that still sends one isn't refused; the value is ignored. If you installed the skill as your own copy, copy it again. Copies made with **Install skill** update by themselves.
- [Fixed] **Open on Windows refuses a path with a comma.** Windows Explorer can read a comma as the end of a file's path. A repo could use that to make **Open** on a picture run a different file. Preview and Copy still work for those files.
- [Fixed] **The command installs in one place only.** `install-launcher` took any path, so a repo could steer an agent into using it to write a file inside `.git`. It now always installs at `~/.local/bin/paseo-progress`. To keep the command somewhere else, move the file yourself.

### 1.23.0

- [New] **Traditional Chinese.** Progress now comes in Traditional Chinese. Pick 繁體中文 under Display in Progress settings, or let it follow each device's language.

### 1.22.5

- [Fixed] **Fewer reads when nothing is on screen.** The desktop and web apps keep your last 10 workspaces open in the background, and each hidden Progress panel kept reading its dashboard every 3 seconds. A hidden panel now stops until you show it again. The pills above the message box also stop checking while the Paseo window is minimized or in a background tab, and check every workspace as soon as you come back. With many workspaces, this cuts the requests Progress sends to the daemon. Thanks to @122yjs for the report (#176).

### 1.22.4

- [Fixed] **Tickets handed to helpers spin while the helper works.** A working ticket spun only while an agent in the panel's own worktree was running. When a lead agent handed tickets to helpers in other worktrees and waited, every working ticket held still and the run could warn it was stale. Now a working ticket also spins while any agent that added or updated it is running, in any workspace, so a lead's note on a helper's ticket doesn't stop it. A helper in another worktree counts once its updates land in the lead's progress file, which means it runs `paseo-progress` from inside the lead's worktree with the lead's `PASEO_WORKSPACE_ID`. A helper that uses the Progress tools in its own worktree still writes to that worktree's dashboard. The line under the title, the stale warning and the pill above the message box count those agents too. Tickets without an agent, or with one Paseo doesn't know, go by the worktree as before.

### 1.22.3

- [Fixed] **ZCode agents open again.** Since 1.21.0, Progress added a note to each new agent's instructions saying when to use the Progress panel. ZCode refuses to open a chat whose instructions have any added text, so every ZCode chat failed to open. ZCode agents now open without the note. They still get the Progress tools.

### 1.22.2

- [Fixed] **Open Progress stays on screen on a phone.** If the popover first showed a short question and you stepped to a long one, the long question pushed **Open Progress** below the screen. Now the question scrolls, and **Open Progress** stays at the bottom of the sheet.

### 1.22.1

- [Fixed] **The pill's popover has room around its text and scrolls on phones again.** Since Paseo 0.20, the text in the popover touched its edges, and on a phone a long question was cut off with no way to scroll to its choices. The question now scrolls between the question count and **Open Progress**, which stay in place, and uses the full height Paseo gives the popover.

### 1.22.0

- [Improved] **Waiting answers use Paseo's own queue.** With **Wait** picked under **When you answer a working agent**, an answer to an agent in the middle of a turn now waits in Paseo's queue above the message box, instead of in one Progress kept itself. You see it there with your own queued messages and can send it now, edit it or cancel it. It reaches the agent as soon as the turn ends, also after Progress or the daemon restarts, and after **Stop** it goes out with your next message. Progress's own **Send now** and **Discard** buttons are gone. A choice you already sent can be pressed again, so an answer you cancelled above the message box is one press away. An answer still waiting in Progress's old queue when you update doesn't go out: its question shows as open again, so answer it once more. Progress now needs Paseo 0.19.1 or later. Paseo shows a plugin's queued message from 0.19.0, and from 0.19.1 a message you send mid-turn no longer takes the waiting answer along with it.

### 1.21.2

- [Fixed] **A special file can't freeze Progress.** If an agent recorded a named pipe as a deliverable, pressing it left Progress waiting for data that never came. A few of those froze Progress in every workspace until Paseo restarted. Now the preview says it isn't a file.

### 1.21.1

- [Fixed] **Download files from another computer.** In the desktop or web app connected to a daemon on another computer, **Open** used to open the file on the daemon's computer, where nobody was looking, and a failure copied a path that only exists there. The button now reads **Download** and saves the file to the computer you're on, and pressing an audio file does the same. This works even when the daemon's computer can't open files, like a Linux server. On the daemon's own computer and in the phone apps, **Open** works as before. A browser has no computer name, so a browser on another computer with a fast direct link to the daemon (40 ms or less) still counts as the daemon's computer and keeps **Open**. Thanks to @Heyvhuang.

### 1.21.0

- [New] **Agents know when to use Progress.** The tools didn't say when to use them, and Claude Code shows only their names until an agent loads one, so long jobs often went unrecorded. Progress now adds a short note to each chat's instructions: keep the dashboard for a job of more than about five steps or 30 minutes, or one that makes files for you to look at, and skip it for answers, lookups and small edits. Only chats that get the tools get the note. Start a new chat or reload one to give it the note. Needs Paseo 0.17.1 or later, the first version that lets plugins add instructions. If you use Codex, update it to 0.121 or later. Older versions of Codex won't start or reopen a chat that has instructions from a plugin.

### 1.20.3

- [Fixed] **Your own skill links stay.** If `paseo-progress` is a link to your own skills folder, such as one in a dotfiles repo, Progress now leaves it alone. Before, it replaced the link with a copy each time it loaded. It still replaces the links that earlier versions made into the plugin.

### 1.20.2

- [Fixed] **The Progress pill comes back when you close the panel.** On desktop and on the web, the pill above the message box used to disappear for good once you'd opened the panel. Now it shows whenever a run is open and the panel is out of sight, and it hides while the panel is on screen. That includes a phone's browser.

### 1.20.1

- [Fixed] **Stuck items show in full.** A short stuck item in the pill's popover no longer fades out as if more text were hidden below it.
- [Fixed] **The message box gets focus back.** On desktop, closing the pill's popover puts the cursor back in the message box instead of on the pill.

### 1.20.0

- [New] **Spanish.** Progress now comes in Spanish. Pick Español under Display in Progress settings, or let it follow each device's language.

### 1.19.2

- [Improved] **Answers go out right away.** An answer to an agent in the middle of a turn now joins that turn, the way Paseo's message box sends by default. To keep answers until the turn ends, pick **Wait** under **When you answer a working agent** in Settings. If you already picked a setting, it stays.

### 1.19.1

- [Fixed] **Clearer Korean wording.** A question's asker now reads 질문자 instead of 출처, and the stale warning no longer says twice that the work may have stopped.

### 1.19.0

- [New] **Korean.** Progress now comes in English, Korean and Simplified Chinese. Pick 한국어 under Display in Progress settings, or let it follow each device's language. Thanks to @junnnie8 for the translation.

### 1.18.1

- [Fixed] **Answer one question after another from the pill.** Sending an answer in the popover above the message box used to close it. Now it moves to the next question still waiting for an answer, and closes only when none is left.

### 1.18.0

- [New] **A ticket's own progress.** A long job, like a training run, can report its percent, when it should be done and a line like "Step 26000/36400" with `ticket update T07 --progress 73 --eta 16m --detail "…"`, or the same fields in `progress_ticket_update`. The ticket's row shows the percent with a slim bar and the time left, its dialog shows them large with the clock time it should be done, and the run's bar counts the share done. Reports can come every minute without filling the progress file or the ticket's timeline, and a ticker line set beside each report replaces the last one too.

### 1.17.1

- [Fixed] **The skill loads in Antigravity, on Windows too.** **Install skill** used to put links in your skills folders, and on Windows those links are junctions, which Antigravity skips. Progress now copies the skill as a plain folder into `~/.agents/skills`, `~/.claude/skills` and `~/.gemini/config/skills`. Links from earlier versions turn into copies on their own when Progress starts. The link in `~/.codex/skills` is removed, because Codex reads `~/.agents/skills`. Press **Install skill** once to add Antigravity's folder. If you copied the skill into `~/.gemini/config/skills` by hand, delete that copy first, or Progress leaves it alone.

### 1.17.0

- [New] **One dashboard per workspace.** Paseo can open several workspaces on one folder. They used to share one Progress dashboard, so a new run in one replaced the run in the other. Now each workspace has its own. A worktree with one workspace looks the same as before, and a run that was going when you updated stays on screen and carries on. An agent that a schedule starts gets a workspace of its own, so its progress now shows there, not on your other workspaces. With the schedule's **Archive on finish** on (the default), that workspace and its dashboard are archived when the run ends. Turn it off to keep them. Progress now needs Paseo 0.16 or later, the first version that tells an agent's shell which workspace it's in.

### 1.16.3

- [Improved] **A file outside the worktree says why it isn't shown.** Progress previews only files inside the worktree, because agents choose the files listed and a repo an agent reads could steer one toward private files like SSH keys. The preview used to say only that the file was outside the worktree. Now it gives that reason, with a prompt to copy that asks your agent to save the files it makes for Progress inside the worktree.

### 1.16.2

- [Improved] **Icon-only send and copy buttons.** On each choice and on your own answer, Send is now an up arrow, the same icon as Paseo's message box, and Copy is its icon alone. Choice descriptions get the room the words used to take, so they wrap less. Screen readers still read each button's full name, such as "Send Q2 B to your agent". **Send now** on a waiting answer uses the up arrow too.

### 1.16.1

- [Fixed] **Send and Copy sit inside your own answer.** Once you type, they show inside the field at the bottom right, in line with the choices' buttons, instead of on a line under it. Nothing below the field moves when you start typing.

### 1.16.0

- [New] **Write your own answer.** Under a question's choices is a text field for an answer none of them fits. It continues bulleted, numbered and checkbox lists, renumbers the items after a new one, and keeps a half-written answer when you close the question.

### 1.15.0

- [Improved] **Needs Paseo 0.15 or later.** Progress now uses the hook names Paseo 0.15 introduced, so it keeps working once Paseo drops the old names.
- [New] **Send an answer to the agent.** Press **Send Q2 B** on a choice, and the agent that asked gets `Q2 B`, without a trip to the message box. Copy stays beside it. For an agent that isn't in this workspace, only Copy shows.
- [New] **Answers wait for a working agent.** An answer to an agent in the middle of a turn goes out when the turn ends, together with any others. Until then you can send it now or discard it. To always send right away, change **When you answer a working agent** in Settings. If you stop the agent, or Progress restarts, waiting answers stay with you until you send them.

### 1.14.7

- [Fixed] **Subagents record progress from their own folder.** Claude Code can give a subagent its own copy of the repo. To record progress from there, the subagent had to switch to its agent's worktree first, and Claude Code refused the command whenever it also ran git. The `paseo-progress` command now sends a subagent's progress to its agent's dashboard from the subagent's own folder, and the skill no longer tells subagents to switch folders.
- [Fixed] **A step can start in a stage.** Agents often add a step that is already under way and name its stage in the same call. Progress refused the stage, the step was never added, and every later step that waited for it failed too. `paseo-progress ticket add` and the Add ticket tool now take a stage.
- [Fixed] **An empty ticker hides it from the command too.** `paseo-progress ticker set ""` asked for text, though the ticker tool hides the line when it gets `""`. Both now hide it.

### 1.14.6

- [Fixed] **The Progress pill spins only while work is happening.** It used to show a spinner until you first opened the panel, even after every ticket was done or the agent had stopped. Now it spins while an agent in the worktree is running and tickets are left, and shows the checklist icon otherwise. On phones, the pill that stays above the message box follows the same rule.
- [Fixed] **The panel moves only while work is happening.** After the agent stopped, the line under the title, the ticket in progress and its part of the progress bar kept moving for up to 15 minutes. Now they move only while an agent in the worktree is running and hold still when it stops. After 15 minutes with no update, the amber warning appears as before. If the agent finished every ticket but never closed the run, the line under the title kept spinning for good. It now shows a check.

### 1.14.5

- [Fixed] **Agents record your answer on the first try.** In Claude Code, an agent that hadn't loaded the answer tool guessed its field names, and the call failed once before the agent retried. The skill now has agents load every Progress tool at once, and again after Claude Code compacts a long chat. Asking a question also tells the agent which fields the answer takes.

### 1.14.4

- [Improved] **Agents learn what Paseo's preview blocks.** Paseo opens an HTML deliverable in a sandboxed preview, where some common page code fails without a visible error. Saving to localStorage, sessionStorage, cookies or IndexedDB throws, so a page that loads its saved state first stops before it draws anything. `alert`, `confirm`, `prompt`, `window.open` and form submits do nothing, `navigator.clipboard` throws, and one syntax error stops a whole script. The skill and the command help now list these, with what to do instead.

### 1.14.3

- [Fixed] **Open hands only pictures, video, audio, PDFs and text to their default app.** This fixes a security issue in opening deliverables. Progress used to open any file an agent recorded with its default app, and for a script or an app that means running it. Now Open works only for images, video, audio, PDFs and text files. Pressing any other file, an SVG file or a folder copies its path, and an HTML page always opens in Paseo.
- [Fixed] **Agents can't install the paseo-progress command.** This fixes a security issue in the agent tools. You install it yourself with **Install command** in the Progress panel.
- [Fixed] **HTML reports open in Paseo's own preview.** This fixes a security issue in the HTML preview. Progress used to show a report on a screen of its own and copy the files it loaded into the page, which could hand the page a file git ignores. Now pressing an HTML report opens it in a Paseo tab, on desktop and on phones. Paseo's preview runs the page's own scripts but loads nothing from the web, and Progress no longer copies files into the page, so a report needs its CSS in the page and its images embedded in the file.
- [Fixed] **The Windows command runs the Node that installed it.** This fixes a security issue in `paseo-progress.cmd`. It now names the full path to Node, and it looks for Paseo from Node's folder. Because the command changed on every system, the panel asks you once to update it.

### 1.14.2

- [Fixed] **Links in a question open, and its text can be selected.** A web address in a question or in its background used to show as plain text, so you couldn't click it, and the question itself couldn't be selected or copied. The question dialog now draws the question and its background with Paseo's own Markdown view, so an address is a link and the question's text can be selected and copied. The text on an option, and what choosing it leads to, can be selected too. Because the text is read as Markdown now, characters like `*` and `_` format it, a line starting with `#` or `-` becomes a heading or a list, and the background takes Paseo's body size and color instead of the small, muted style it had.

### 1.14.1

- [Fixed] **Run history stays in its folder.** This fixes a security issue in saving run history. Progress now saves a run only when the dashboard can read the line that started it, and only into a folder inside the repo and outside `.git`.
- [Fixed] **HTML previews keep ignored files and `.git` out.** This fixes a security issue in the HTML preview. No preview gets files in `.git` written into it, and a page that git tracks no longer gets files git ignores, like a `.env`. A page in an ignored folder, like an agent's report in `.scratch`, still shows the files in its own folder and the folders below it. If git can't run in the repo, a preview shows the page without the files it loads from the repo.
- [Fixed] **Progress no longer reads its old files in `.scratch`.** This fixes a security issue in how Progress handled a run that version 0.1.x left in `.scratch`. Progress now keeps its files outside the repo for every worktree and never reads, moves or changes the files 0.1.x left there. A 0.1.x run that was never opened since 0.2.0 stays there and no longer shows in the panel.

### 1.14.0

- [New] **Agents can record progress with Paseo tools.** On Paseo 0.14 and later, Progress hands agents a tool for each common command, like `progress_ticket_update` and `progress_question_ask`. Nothing needs installing, and every update names the agent that sent it. Agents get them once you turn on **Settings → your host → Agents → Enable Paseo tools**, which also lets them start, message and stop other agents. **Agent tools** in Progress settings shows whether it's on and how to turn it on. The skill now uses the tools when an agent has them and the `paseo-progress` command otherwise, so Paseo 0.13 and agents without the tools work as before.
- [New] **Progress tool calls read plainly in the chat.** Instead of Paseo's generic tool row, each call shows the Progress icon and one line of what it recorded, like "Added T01: Export button (30m)". A failed call shows its error in red. Tap a row to see everything the tool returned.

### 1.13.1

- [Fixed] **Ticket tabs fit on a phone.** On a phone, a ticket's tabs used to wrap and leave Deliverables alone on a second line. They now stay in one row that you swipe sideways. When some tabs are out of sight, that edge of the row fades and shows an arrow you can tap. The tab you pick scrolls into view, and so does the one you had open when you come back to the ticket.
- [Fixed] **Open chat stays on one line.** On a phone, the Open chat link beside a ticket's agent no longer wraps. The agent's name gets shorter instead.
- [Fixed] **Larger question arrows in a phone's browser.** In the pill's popover, the arrows that step through questions and the Open Progress button now have the same finger-sized buttons in a phone's web browser as in the Paseo phone apps.
- [Fixed] **Screen readers hear which tab is selected in the desktop and web apps.** They also hear whether the finished tickets and a write-up are shown or hidden. Before, only the phone apps passed this on.

### 1.13.0

- [New] **PDF previews.** A PDF the agent records now opens in the preview in Paseo's desktop and web apps, with a loading percentage while it arrives. Any PDF you open in a Paseo tab now shows in that tab, up to 100 MB on desktop and 25 MB on a phone. A PDF deliverable also has a button beside Copy that opens it in a tab, which is how you see it on an iPhone or iPad.

### 1.12.1

- [Fixed] **Long files fill the preview on a phone.** In Paseo's web app at phone width, a long file opened from a list of several files filled only the top half of the sheet, and the bottom half stayed empty. The file now fills the sheet down to its path and buttons.

### 1.12.0

- [Improved] **Markdown deliverables show formatted.** A `.md` or `.markdown` file now opens in the preview with its headings, lists, tables, code blocks and images drawn by Paseo's own Markdown view. An image with a relative path loads from the file's own folder. A link to another file in the worktree opens that file in Paseo, except on a phone, where Paseo doesn't open file links from a plugin's dialog. MDX files still show as plain text, because Paseo would hide their components.
- [Improved] **Ticket write-ups show formatted.** A ticket's write-up is drawn the same way. Its headings stay smaller than the ticket's title, and front matter stays out of the short version.
- [Fixed] **Long previews end on a whole line.** A text file over 256 KB used to stop wherever the 256 KB ran out, sometimes in the middle of a character. Now it stops at the last whole line, above the note that says the file goes on.
- [Improved] **Needs Paseo 0.13 or later.** Progress now uses Paseo 0.13's plugin interface and its Markdown view. On an older Paseo, the version you already have keeps working.

### 1.11.0

- [Improved] **Agents can change their recommendation.** When you ask an agent about an open question and explaining it changes the agent's mind, it can now change its recommendation, and the question card shows the new one. In Keep building mode, the agent also switches the work it already built to the new recommendation.

### 1.10.0

- [Improved] **Progress opens in Explorer on phones.** On Paseo 0.13 or later, the phone app opens Progress in Explorer, as the desktop app does, and lists it in Explorer's New tab menu. If a Progress tab from an earlier version is still open on your phone, you can close it.

### 1.9.0

- [Improved] **The pill's popover shows one question at a time.** You used to scroll past every open question to reach the one you wanted. Now **Question 2 of 3** sits at the top with back and next arrows. Copy an answer and the popover opens on the next question the next time you press the pill.
- [Improved] **A long question shows there's more below.** When a question runs past the bottom of the popover, its last lines fade out until you scroll to the end. Before, it stopped at the edge and looked finished.

### 1.8.0

- [New] **HTML reports open on a server with no screen.** An HTML report on a computer that can't open it, like a Linux server, used to fail and copy the file's path. In the desktop app it now opens across Paseo's main area, with its pictures, styles and scripts. Esc or Close takes you back. Where the computer can open it, it still opens in your browser.
- [Improved] **What's new banner.** The headline gets the banner's full width, with **See what's new** under it.

### 1.7.0

- [New] **See screenshots full screen.** In an image preview, press **Full screen** or click the image to fill the window with it. Esc takes you back to the preview, still open. The arrow keys still move between images. A long screenshot also gets **Fit to width**, which fills the width so you can scroll down it.
- [Fixed] **A preview that can't load says why right away.** A missing file, one too large to preview, or one outside the worktree showed a spinner for several seconds before the reason.

### 1.6.0

- [New] **Read the skill in Settings.** Progress settings has an Agent Skills section. **View skill** shows the instructions agents get, and **Install skill** appears there when the skill isn't installed.
- [Fixed] **The skill stays linked after updates.** Paseo puts each plugin update in a new folder, so after every update Progress asked you to press **Update skill**, even when the skill hadn't changed. Progress now fixes the link itself.
- [Improved] **What's new catches you up.** If you skip an update, What's new now shows the changes from every version you missed, newest first.
- [Fixed] **Code inside lists.** A code block inside a list item in a write-up no longer shows shifted to the right.

### 1.5.1

- [Improved] **Settings screenshot.** It shows the new Language setting.

### 1.5.0

- [New] **Simplified Chinese.** Progress now comes in English and Simplified Chinese. Pick one under Display in Progress settings, or let it follow each device's language. Thanks to @xzthemeofsss for the translation.

### 1.4.0

- [New] **Choose what agents do while a question waits.** Open Settings with the cog at the top right of the Progress panel. **Stop** halts all work until you answer. **Work around**, the default, holds only what your answer affects, which is how questions already worked. **Keep building** builds the agent's pick and changes course if you choose another.
- [New] **Big questions always wait.** In Keep building, the agent still waits when building ahead would send something off your computer, set something people outside the repo rely on, or carry most of the remaining work. The question says which.
- [Improved] **Every open question shows what the agent is doing.** It reads "Agent stopped until you answer", "Waiting for you", or "Building with B" and the name of option B.
- [Improved] **A shorter agent skill.** It's about half as long, and agents get the rule for your mode each time they ask.
- [New] **What's new, once per update.** After an update, a banner in the panel shows that version's changes. Closing it hides it until the next version.
- [Fixed] **Bold text in ticket write-ups.** Words marked bold in a ticket's write-up used to show as plain text.

### 1.3.1

- Progress works on Windows (#84). Before, `paseo-progress` stopped with "The progress plugin is not installed in Paseo", and **Install skill** couldn't find the plugin. On Windows, Paseo's command is `paseo.cmd`, and Node can start a `.cmd` file only through cmd. Both now go through cmd on Windows, and both also check where Paseo installs its command.
- On Windows, **Install command** also adds `paseo-progress.cmd`, so agents in PowerShell or cmd can run `paseo-progress`, not just those in Git Bash.
- On Windows, **Install skill** makes junctions instead of symlinks, so it works without admin rights or Developer Mode.
- The banner no longer says the command's folder is missing from `PATH` on Windows when it's there.
- If you worked around this by hand, delete your own `paseo-progress.cmd`, then press **Update command**. Also remove `PASEO_PROGRESS_PLUGIN_DIR`, or the command keeps running the folder it names after the plugin updates. Skill links you made yourself keep working, and the panel offers **Update skill** once the plugin folder changes.

### 1.3.0

- The file preview has a **Copy** button beside the path. It copies the full path, so you can paste it into your message to the agent without closing the preview. Before, the path was cut off when it was long, and you had to close the preview and copy it from the list.
- The path stays in view below a tall image or long file. Before, it scrolled with the file and you had to scroll to the bottom to see it.

### 1.2.0

- A folder deliverable opens in Paseo as a list of its files. Press a file to preview it, or a folder inside to list that one; **Back** returns to the list. This works from a phone and when the worktree is on another computer. Before, Progress asked the computer running Paseo to open the folder. On a Linux server with no desktop, that failed with `spawn xdg-open ENOENT`.
- A folder attached to a question lists its files the same way.
- Every **Back** button says just **Back**. Before, it named where it went, like **Back to Q3**.
- The preview hides **Open** when the computer running Paseo can't open files, like a Linux server you reach over ssh. There, a file Paseo can't preview copies its path and says why: `Can't open files on my-server. Copied path`.
- Error messages in the panel no longer end in Paseo's `requestType=… code=…` text.

### 1.1.0

- Videos play in the preview. MP4, MOV and WebM files up to 200 MB play in Paseo's desktop app, with a loading percentage while they arrive. On a phone, a video opens on the computer running the Paseo daemon, as before.
- The left and right arrow keys move to the previous and next file in a preview. **Next** has focus when the preview opens, so Enter moves on too.
- An image too tall for the preview, like a phone screenshot, could make it flicker between two sizes until you closed it. It now opens at its real shape and holds still.

### 1.0.0

- Version 1.0. Nothing you use changes. From now on, a new first number means an update breaks something, a new middle number means a new feature, and a new last number means a fix.
- The pill above the message box fits again when questions are waiting and something is stuck. It reads `2Q · 1 stuck`. Before, Paseo cut it off at `2 questions · 1 st…`.
- A time like `(11m ago)` moves to the next line whole. It no longer splits in the middle.
- Every duration uses one style, like `2h 15m`. Before, the progress bar said `2 h 15 min` and the finished tickets said `2.3 h` for the same work. Estimates show the minutes you set, so a 90-minute ticket reads `1h 30m`, not `1.5 h`.
- New screenshots in this README.

### 0.4.0

- Needs Paseo 0.11 or later. The plugin now carries its own icon and screenshots, and Paseo 0.9 and 0.10 refuse to load a plugin that does. On an older Paseo, the version you already have keeps working.
- The plugin store now takes the icon and screenshots from each release, so they match the version you install.
- New screenshots in this README.

### 0.3.5

- The plugin's page in Paseo's plugin store now says that pressing **Open** in a preview opens the file in an app on the computer running the Paseo daemon, even from your phone.

### 0.3.4

- Installing the plugin no longer downloads any other npm packages. The `paseo-progress` command is now built into a single file that includes zod. The plugin used to install `@getpaseo/client` just for its types; it now gets them from the plugin SDK that Paseo already provides.

### 0.3.3

- The skill now has subagents record their own progress, so the dashboard stops warning "possibly stale" while they work. Since Paseo 0.11, an agent waiting on background subagents shows as idle. After 15 minutes with no update, the dashboard said the work may have stopped even though the subagents were still at it. Now the agent gives each subagent the worktree path and ticket id, and the subagent records its stages and a ticker line. If the Progress panel shows **Update skill** after you update, press it so agents get the new instructions.

### 0.3.2

- The plugin's page in Paseo's plugin store now uses the plugin's own description instead of text the store copied from paseo.cafe.

### 0.3.1

- Installs again with npm 12. Installing failed with `npm ci` asking for a `package-lock.json`, because npm 12 no longer reads the lockfile this plugin shipped ([#53](https://github.com/stevecastaneda/paseo-plugins/issues/53)). The plugin no longer runs its own install step; Paseo's npm install already brings in what it needs.
- Install from npm or Paseo's plugin registry. Installing straight from GitHub no longer works.
