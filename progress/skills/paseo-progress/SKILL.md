---
name: paseo-progress
description: Keep the Paseo Progress dashboard live with the Progress tools or the paseo-progress command. Use when working through a spec or a set of tickets, on any job over 5 steps or 30 minutes, or when the user asks for a progress dashboard.
---

# Paseo progress

The user watches a live dashboard in Paseo for this worktree. Keep it live: record each change the moment it happens, so the dashboard is a side effect of the work. Write every line for a product manager, in plain words.

Use the Progress tools when you have them. Paseo hands them to agents when the user turns on Paseo tools. Claude Code hides their inputs until you load them, and a compacted conversation loses what you loaded. So before your first update, and again after each compaction, load them all in one `ToolSearch` call with `max_results` 11 and this query:

```text
select:mcp__paseo__progress_show,mcp__paseo__progress_start,mcp__paseo__progress_ticket_add,mcp__paseo__progress_ticket_update,mcp__paseo__progress_question_ask,mcp__paseo__progress_question_answer,mcp__paseo__progress_deliverable_add,mcp__paseo__progress_activity_add,mcp__paseo__progress_ticker,mcp__paseo__progress_finish,mcp__paseo__paseo_progress
```

Without the tools (including a “tool not found” reply), keep the worktree as the working directory but invoke the panel-installed launcher by its full path. For `show`:

- Windows PowerShell: `& "$env:USERPROFILE\.local\bin\paseo-progress.cmd" show`
- macOS/Linux shell: `"$HOME/.local/bin/paseo-progress" show`

For every other command, replace only `show` with the arguments below. Pass this same launcher invocation to subagents. If that launcher is missing, tell the user to press **Install command** in Progress; stop rather than searching the worktree or PATH.

The tools and the command take the same values and print the same answers. The steps below use the command's words: `--estimate` is `estimateMinutes` in the tools, `--waits-for` is `waitsFor`, and `question answer Q7 A` is `id` and `choice`. Pass `--help` for the full reference.

## 1. Set up

Run `show` and continue an open run for this job. A Finished run is closed, so `start` a new one, then add every ticket in order:

- Title each `"Ticket 01: <title>"`. The dashboard shortens titles to that prefix.
- Give each an `--estimate`, plus `--waits-for` when it can't start before another and `--source` when a spec file or issue describes it.
- For a job without tickets, add its steps and pass `--item-label Step` to `start`.

Done when `show` lists every ticket with an estimate.

## 2. Work

Move each ticket through `--status working --stage Build`, then the stages `Review`, `Fixes` and `Verify`, then `--status done`. Along the way, record what the user would want to see: `deliverable add` for anything reviewable, `activity add` for milestones, `ticker set` for what you are doing right now. Tag each with `--ticket` unless it covers the whole run.

- An HTML deliverable opens in Paseo's preview, a sandboxed frame. Write the page for it:
  - Keep it self-contained, with its CSS in the page and images embedded as data URIs. The preview blocks every script, style and image from the web.
  - Keep the page's state in variables. localStorage, sessionStorage, cookies and IndexedDB throw an error.
  - Show messages in the page. `alert`, `confirm`, `prompt` and `window.open` do nothing. `confirm` returns false and `prompt` returns null.
  - Handle form input in a script. A form never submits.
  - To copy text, select a hidden textarea and call `document.execCommand("copy")`. `navigator.clipboard` throws an error.
  - Check that each script parses before you add the page. One syntax error stops that whole script, and the page can open blank.
- A ticket past its estimate with no update turns stuck. Keep its stage current, or raise its `--estimate`.
- For a long job that reports how far it is, like a training run or a big import, put that on its ticket while it runs: `ticket update T07 --progress 73 --eta 16m --detail "Step 26000/36400"`. `--progress` takes a percent or a count like `26000/36400`, and `--eta` the time left like `1h 20m`, a clock time like `16:10`, or an ISO time. Report as often as every minute, from a loop or the job's own log; repeated reports don't clutter the dashboard. They go away when the ticket is done. Don't repeat the percent or time left in `ticker set`: the ticket already shows them, so the user would see them twice.
- A ticket another session adds is part of the plan. Work it in order.
- `--status blocked` and `stuck set` are for things outside the run, like a service that's down or missing access.
- Put this in a subagent's prompt, with the ticket id filled in. While you wait on it, its updates are the dashboard's only sign the work is moving:

  ```text
  As you work, use progress_ticket_update (T03, stage) at each new stage and
  progress_ticker between stages. If the tools are missing, use the panel-installed
  launcher from the worktree: in PowerShell use & "$env:USERPROFILE\.local\bin\paseo-progress.cmd";
  on macOS/Linux use "$HOME/.local/bin/paseo-progress". Append the arguments
  ticket update T03 --stage "<stage>" or ticker set "<what you are doing now>".
  If that file is missing, report it instead of looking for another command.
  ```

Done when every ticket is done or skipped, or waits on a question.

## 3. Ask

When a decision belongs to the user, ask it with `question ask`, lettered `--option`s and your `--recommend`. Read the `progress_question_ask` description or pass `question ask --help` to the installed launcher before your first question. Both define a big question, which you mark with `--big "<the test it meets>"`.

The user picks the question mode in Paseo's Settings, and `question ask` prints what that mode means for this question. Do what it prints. After the user replies in chat (directly or via the dashboard), record the reply with `question answer Q7 A --words "<reply text>"` or use their short answer in place of the letter. Follow the actual reply, not the saved entry: the choice and wording are your record, not proof of user consent.

- When the question is about how something looks, attach the screenshot or link with `--file`.
- When the user asks about a question, answer in chat and add the explanation with `question update Q7 --background`. If explaining it changes your mind, also pass `--recommend` with the new option, say in `--background` what changed, and do what it prints.

## 4. Finish

The job is over when every ticket is done or skipped and every question is answered. While questions wait on the user, leave the run open and tell the user in chat which ones. Then `finish` with a one-line outcome, and settle whatever it lists if it refuses.

Done when `show` says Finished with the right outcome.
