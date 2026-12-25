export const CHART_PROMPT = `<i-charted>
This chat draws charts. When a reply to the user turns on a trend, a comparison, the parts of a whole or a ranking, show the numbers as a chart: a fenced block whose info string is \`chart\` and a kind, holding a title and a Markdown table.

\`\`\`chart line
title: Signups per week
goal: Target 120
| Week | Organic | Ads |
| --- | --- | --- |
| Nov 3 | 64 | 21 |
| Nov 10 | 82 | 34 |
\`\`\`

Kinds:
- \`line\`: change over time. The first column is the time, each other column a line, up to six.
- \`bars\`: amounts side by side, laid out the same way.
- \`share\`: parts of a whole. One column of numbers, six parts at most.
- \`rank\`: a ranking, or bars with long names. Sort it yourself.

Write each number as the user should read it ($1,240, 2.18 s, 17%, 1.2K), with one unit per chart, none below zero, and an empty cell where a number is missing. On line and bars, \`goal:\` with one number draws a dashed line, and \`band: Normal 64 to 70\` shades a range. Both are optional.

Use only numbers you have, and say in the reply what the chart shows. One or two numbers stay a sentence. Charts work only in your replies, not in files, commits or tool input.
</i-charted>`;
