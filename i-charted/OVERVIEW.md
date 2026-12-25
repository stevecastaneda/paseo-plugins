I Charted lets agents draw charts in their replies. Ask about signups, load times or last month's bill, and the chart appears in the chat with the answer. There's nothing to set up. Needs Paseo 0.15 or later, and Node.js 22.18 or later on the computer running the Paseo daemon.

There are four kinds of chart. A line chart shows change over time. A bar chart compares amounts side by side. A share bar shows the parts of a whole with each part's percent. A ranking lists items with a bar under each. Line and bar charts can have a dashed goal line and a shaded normal range.

Move the mouse over a line or bar chart to see every value at that point, or tap it on a phone. Show numbers opens the table behind the chart. Charts follow your theme's light or dark background and fit the width of the chat, including on a phone.

The plugin adds a short note to your agents' instructions that says when a chart helps and how to write one: a `chart` code block with a title and a Markdown table. One or two numbers stay in a sentence. If the plugin can't draw a block, it shows the table and says why.

Claude, Codex, OpenCode, Pi and Oh My Pi agents get the note. Agents Paseo runs over ACP, such as Copilot and Cursor, don't, but the plugin draws any `chart` block they write. So far I've tested the note only with Claude. Chats that are already open get it the next time you message them. Paseo restarts the agent's process to add it, and the conversation carries on.

Charts start at zero, so a table with a number below zero shows as a table. Each chart takes one unit and up to six lines, bars or parts. The plugin makes no network requests, runs no programs, and saves nothing.
