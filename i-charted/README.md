<img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/i-charted/icon.png" alt="" width="64" height="64">

# I Charted

A plugin for Paseo 0.15 and later. Ask an agent about numbers and it draws the chart in its reply, right in the chat. There's nothing to open and nothing to set up.

<img src="images/1-line-and-bars.png" alt="A reply with a line chart of signups per week, its values shown at Nov 10, and a bar chart of revenue by plan" width="600">

## The four charts

| Chart   | Good for                                               | Takes                        |
| ------- | ------------------------------------------------------ | ---------------------------- |
| `line`  | Change over time                                       | Up to six lines              |
| `bars`  | Amounts side by side                                   | Up to six bars in each group |
| `share` | Parts of a whole, with each part's percent             | Up to six parts              |
| `rank`  | A ranking, or bars whose names are too long for `bars` | One column of numbers        |

Line and bar charts can also show a dashed goal line and a shaded range, like "Normal 64 to 70".

Move the mouse over a line or bar chart to see every value at that point. On a phone, tap it, and tap again to close it. **Show numbers** opens the table behind the chart.

<img src="images/2-share-and-rank.png" alt="A reply with a share bar of where sessions start, a ranking of the slowest pages and a bar chart of orders per day" width="600">

The charts follow your Paseo theme's text size and its light or dark background. They fit the width of the chat, including on a phone.

<img src="images/3-phone.png" alt="The signups and revenue charts at phone width" width="300">

## How an agent writes one

The plugin adds a short note to your agents' instructions. It tells them to use a chart when a reply turns on a trend, a comparison, the parts of a whole or a ranking, and to leave one or two numbers in a sentence. You can also ask for a chart by name.

A chart is a fenced block with a Markdown table in it:

````markdown
```chart line
title: Signups per week
goal: Target 120
| Week | Organic | Ads |
| --- | --- | --- |
| Nov 3 | 64 | 21 |
| Nov 10 | 82 | 34 |
```
````

`goal:` and `band:` are optional. An empty cell leaves a gap in the line. The numbers keep the units the agent wrote, like `$1,240`, `2.18 s` or `17%`.

While the agent is still writing the block, the chat shows the title and "Drawing the chart...". If the plugin can't draw a block, it shows the table instead and says why.

## Agents

Paseo gives the note to Claude, Codex, OpenCode, Pi and Oh My Pi agents. Agents that Paseo runs over ACP, such as Copilot and Cursor, don't get it. Any agent's `chart` block is drawn, so you can paste the example above into one of those chats and ask for charts like it. So far I've tested the note only with Claude.

Chats that are already open get the note too. The first time you message an idle one after installing, Paseo restarts its agent process to add it, and the conversation carries on. If the agent has background work running, Paseo waits for that to end first.

When you remove the plugin, the note goes too. Charts in old replies then show as plain code blocks.

## Limits

- Charts start at zero, so a table with a number below zero shows as a table.
- Each chart takes one unit. Dollars and seconds need two charts.
- A chart takes up to 400 rows.
- Only an agent's replies are drawn. A `chart` block in a file or in your own message stays a code block.

The plugin makes no network requests, runs no programs, and saves nothing.

## Install

```sh
paseo plugin add npm:@stevecastaneda/paseo-i-charted
```

Enable plugins under **Settings → Plugins** on the Paseo host. You need Node.js 22.18 or later on the daemon host.

## Credit

The look and the line-smoothing code come from [T3 Code](https://github.com/pingdotgg/t3code), under the MIT license in [LICENSE-t3code](LICENSE-t3code).

## Changelog

### 1.0.0

- First version: line, bar, share and rank charts in agent replies, with values on hover or tap, goal lines, shaded ranges, and the table behind each chart.
