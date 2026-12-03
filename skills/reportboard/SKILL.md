---
name: reportboard
description: A window for showing the user a report written in Markdown — measurements, investigations, comparisons, estimates — laid out by the tool. The user selects text and comments on it, then sends all the comments to the AI (the calling agent) at once; the comments are kept apart from the Markdown. Use it instead of hand-writing HTML whenever you show the user a report, or when the user says "show me the report", "open it in reportboard" or "let me read the estimate". The report counterpart of moodboard and textboard.
---

# reportboard — show a Markdown report and take the user's comments on it

Open it with the `reportboard` command (a WKWebView window via bun + webview-bun). **No server or browser needed.** Do not write HTML or CSS for a report: write Markdown and let reportboard lay it out.

## Flow

1. Write the report as a Markdown file (where the project keeps such records, or under `/tmp/<project>/`)
2. Open it with `reportboard --target <name> <file.md>`
3. Start receiving right away (see "Receiving comments"): in Claude Code, `reportboard watch --target <name>` with the Monitor tool; elsewhere, `reportboard wait --target <name>` in the background
4. The user reads, selects text and comments on it, and presses "Send to AI". You get every comment on the report, and the user's note about the whole report, as one JSON
5. Read the Markdown file again (the user's comments point at its lines as they are now), then go through the comments and the note:
   - When they ask for a change (rewrite, add, remove, reorder, recalculate …), edit the Markdown file. The window reloads it by itself, and each comment stays on its text
   - When they ask a question, answer it
6. Write your answers, and what you changed (which part, what is different now), in the conversation with the user. The window has no place for your replies
7. Do not delete the user's comments; the user deletes them. They stay in the window, and every later send carries them again: `sentBefore: true` marks the ones you already got
8. With wait, go back to 3 and run it again; watch keeps running

When nothing is receiving, the window tells the user to say "レポートのコメントを見て" / "check the report's comments" in the conversation. When they do (or say "reportboard を見て" / "check reportboard"), start `watch` (or run `wait`): what was sent meanwhile is handed over at once.

When the user asks you to "open this report again in a window I can send comments from" (「このレポートを、コメントを送れる窓で開き直して」), the window was opened without `--target`: open the same file with `--target`. The comments are the same there.

`reportboard reply` no longer exists. If a note or an older instruction tells you to reply in the window, write in the conversation instead.

## Opening

```sh
command -v reportboard >/dev/null || bun install -g github:mohhh-ok/agent-boards
reportboard --target <name> <file.md>; echo "rc=$?"
```

- Run it in the foreground. Do not add `nohup`, `&` or `disown`; the window lives in its own session and the launcher exits within seconds
- Use `--target` (start the name with the project name; letters, digits and `. _ -`). The same name switches the open window to the file. Without `--target` the user can write comments but cannot send them to you
- Report "opened" only when the rc is 0 and stdout has `opened target=...`. rc=2 means it was not shown in time (the log path is printed)
- Editing the file is enough to update the window; do not reopen it

## Writing the report so it reads well

- Put the conclusion right under the `#` title. Use `##` for sections (they become the contents) and `###` inside them. Make headings and row names say what they are about: they are how a comment's place is told to you (`section`)
- For a breakdown of effort, cost or time, write one item per line as `- <name> — <number> <unit>` with the same unit on every line. It is shown with the number first and a bar, so the heavy items stand out. Under each item, write what it is made of as a nested list, one piece of work per line, and its assumptions and notes as a `>` quote. Do not run the pieces together in one sentence: the details are shown as written, and one long line is hard to read

  ```md
  - A. Camera check — 4.5 人日
    - AWS setup (IAM, policy, Pulumi) 0.5
    - Tests and a check on real devices 1

    > Withdrawals come through the existing contact form; no screen of their own
  - B. Selfie capture — 5.5 人日
    - Recording screen 1.5
  ```
- Put comparisons in a GFM table. Write numbers with their unit in the cell (`38 秒`, `12 円`) and nothing else; such columns get right-aligned bars
- Use `>` for notes. Do not write raw HTML (it is shown as text)

## Receiving comments

In Claude Code, run `watch` with the **Monitor** tool:

```sh
reportboard watch --target <name>
```

- It keeps running and prints each send as one line of JSON (the shape below, on one line), so each one arrives as a notification while you keep working and talking. Sends queued before it started come first. The window shows the user when you took each one
- Monitor stops it after its time limit (30 minutes at most) and tells you so. Start it again right away. Stop it when the user is done with the window
- It ends with rc 3 when the user closes the window; then do not start it again

Without Monitor (Codex and others), run `reportboard wait --target <name>` in the background, and again as soon as it returns. Sends made while nothing was receiving are all handed over at once: one as a JSON object, several as a JSON array, oldest first. Handle every one.

Each send:

```json
{ "file": "/path/report.md", "instruction": "the user's note (may be empty)",
  "comments": [
    { "id": "c-…", "section": { "level": 2, "heading": "内訳 — 51 人日", "row": "A. Camera check" },
      "line": 12, "endLine": 12, "quote": "4.5", "comment": "Can the tests come down to 3.5?", "sentBefore": false },
    { "id": "c-…", "section": null, "line": null, "endLine": null, "quote": "…", "comment": "…", "lost": true, "sentBefore": true } ],
  "sentAt": "…" }
```

- `quote` is the text the user selected, as shown on screen (without Markdown marks). `line` / `endLine` are the 1-based lines of the file on disk where it starts and ends, as the file was when the user sent. Read those lines before editing
- `section` is the nearest heading above the text; `row` is there when the text is inside a breakdown row (that item and what is nested under it). When you change a number, check the total and anything else that adds it up
- `lost: true`: the text the comment was on is gone from the report (usually after your own edit). Treat its `quote` as what it was about
- `sentBefore: true`: you got this comment in an earlier send. Do not redo what you already did for it, unless the note asks
- `legacySection` instead of comments: a message sent from an older version of the window, about that heading (and row). Handle `instruction` as a comment on that place
- rc: 0 = got some / 1 = the window is not open / 2 = `--timeout` passed / 3 = the user closed the window (stop receiving)

## Closing

`reportboard --close <name>` closes the window. `reportboard --list` lists open ones.

Details: [docs/reportboard.md](https://github.com/mohhh-ok/agent-boards/blob/main/docs/reportboard.md)
