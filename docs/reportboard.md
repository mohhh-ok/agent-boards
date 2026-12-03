# reportboard

A window for reading a report your AI wrote, commenting on it, and sending your comments to the AI.

When your coding agent (Claude Code etc.) finishes a measurement, an investigation or an estimate, it writes the report in Markdown and opens it in reportboard. The window lays it out the same way every time and follows the file while the agent rewrites it. You select text and comment on it as you read; "Send to AI" hands all your comments to the agent at once. The comments are kept apart from the Markdown.

## Opening a report

```sh
reportboard --target <name> report.md
```

- `--target` works as in moodboard: a window with the same name is reused and switched to the new file. Without `--target` a new unnamed window opens (you can comment in it, but not send to the AI; see below)
- When the file changes on disk (rewritten whole, edited in place or appended to), the window reloads it within a second and keeps the scroll position. The top bar and the window title follow it, and the top bar says when it reloaded. If the new version cannot be shown, the top bar says why and the window keeps trying
- Table rows, list items, paragraphs and headings that differ from the version you last cleared the marks on get a change mark: a bar on the left, a light tint and the number of the rewrite they last changed in. The marks stay however many times the agent rewrites the report, and when you close and open the report again; a block changed back to the text you saw loses its mark. The rewrites after the version you saw are numbered 1, 2, … in the order the window found them (rewrites made while no window was open count as one), each in its own colour. A second row of the top bar shows "N changes — show", which moves to each mark in turn, one entry per version with its colour, the time the file was written and how many of its marks are left (pressing it moves through that version's marks), and "Clear the change marks". To see what a block said before, rest the pointer on it or press its number: a bubble under it shows the text it had when you last saw it ("Earlier text:"), with what is no longer there struck through in red and what was added since underlined in green where it went ("(newly added)" for a block that was not there; a table row is shown under its column heads; long texts scroll inside the bubble; when most of the text changed, the earlier text is shown without colours; with colours the bubble says "Changes from the earlier text:"). After "Read", that is the text at the time you pressed it. Press ×, the number again, Esc or elsewhere to close it. Marks made before this was added say the earlier text was not recorded, until the marks are cleared. "Read" on a mark clears that mark only, and "Undo", in its place for 15 seconds after, brings it back; "Clear the change marks" clears them all. The mark you went to from the bar keeps an outline, and "2 of 6" shows after the version entries. Nothing else clears them: not the agent's rewrites, not opening the report again, not sending comments. The first time a report is opened there are no marks. What you saw is kept per report in `~/.reportboard/marks/` and shared by every window showing the report
- `reportboard --close <name>` closes that window; `reportboard --list` lists the open named windows
- Exit codes: 0 = shown / 1 = bad arguments or path / 2 = not shown in time / 3 = the window opened but could not read the report (the reason is printed)

## How the report is laid out

The look is fixed by reportboard; the Markdown only says what is in the report. GFM (tables, task lists) is supported.

- The first `#` heading is the title. `##` headings make the contents on the left of a wide window
- A list where every item starts with `<name> — <number> <unit>` (two items or more, the same unit) is shown as a breakdown: the number first in large type, a bar showing it against the largest in the list, then the name and the details. Long details are cut to two lines; click the row to read the rest, or "Open all details" above the list

  Text after the number on the first line, a nested list and `>` notes under an item are its details, shown as written (a nested list stays a plain list, without bars)

  ```md
  - A. Camera check — 4.5 人日
    - Setup 0.5
    - Adapter 0.5

    > Assumes the existing contact form
  - B. Selfie capture — 5.5 人日
    - Recording screen 1.5
  ```

- A table column whose cells are all numbers with the same unit is right-aligned, with a bar under each number. A row whose first cell is 合計 / 小計 / Total (and the like) is a total: set in bold under a rule, with no bars, and left out of the bars of the other rows
- Quantities with a unit (`人日`, `%`, `円`, `件` …) in running text are set in bold
- Long lists use two columns in a wide window
- `>` quotes are notes, shown at the same size as the text
- Raw HTML in the Markdown is shown as text, not run
- Links to web pages open in the browser. Links to local files reveal the file in Finder; reportboard never opens or runs them

## Commenting and sending to the AI

Select any text in the report — a heading, a sentence, a table cell, a breakdown row or its open details, a note, code, or a stretch across several of them — and press "Comment" next to the selection (or `⌘⌥M`). Write the comment and press Enter (Shift+Enter for a new line; the Enter that confirms Japanese or other IME input does not save; Esc cancels). The text you selected is highlighted, and the comment sits beside it. Write as many as you like. Click a comment's text to change it, "Delete" to remove it. Clicking a highlight brings its comment forward; clicking the quote on a comment scrolls to its text (and opens the breakdown row it is in when the row is closed).

In a window 1000 px wide or more, comments are in a column to the right of the report. In a narrower window, "Comments N" in the top bar opens them as a list from the right.

When you are done, press "Send to AI" in the top bar. A small panel opens with a box for a note to the AI about the whole report (it can stay empty), how many comments go, and whether the AI is waiting. Enter sends. Every comment in the report goes each time, including ones sent before (the panel says how many are new, and the agent can tell them apart); each sent comment shows "Sent 14:02", and changing its text clears that mark. Comments added after a send are counted on the button ("Send to AI (1 new)"). The top bar then says "Sent to the AI at 14:02", and "The AI took it at 14:03" once the agent has it. Right after a send, a line under the top bar says that the answer comes in your chat with the AI. If the AI was not looking at the window, that line stays and says so: what you sent is kept, and telling the AI "check the report's comments" in your chat delivers it.

The window has no place for the AI's answers. The agent edits the Markdown when your comments ask for changes (the window reloads it) and answers and says what it changed in your conversation with it. Comments stay until you delete them; the agent does not delete them.

An unnamed window (opened without `--target`) can hold comments, but cannot send them: "Send to AI" opens the panel with the reason and no way to send. Ask the AI to open the report again in a named window; the comments are the same there.

On the agent's side:

```sh
reportboard watch --target <name> [--timeout <seconds>]   # keeps running; one line of JSON per send (Claude Code: run it with Monitor)
reportboard wait --target <name> [--timeout <seconds>]    # once: what is queued, or the next send (for agents without a monitor)
```

`watch` prints every send as one line of JSON as it comes, starting with the ones already queued, and runs until the window is closed (rc 3). `wait` prints what was sent as JSON and exits; when several sends were queued it prints all of them as a JSON array, oldest first. One send:

```json
{
  "id": "1791851596999-ee1bc1c1",
  "target": "estimate",
  "file": "/path/report.md",
  "instruction": "the note to the AI (may be empty)",
  "comments": [
    {
      "id": "c-…",
      "section": { "level": 2, "heading": "内訳 — 51 人日", "row": "A. Camera check" },
      "line": 12,
      "endLine": 12,
      "quote": "4.5",
      "comment": "Can the tests come down to 3.5?",
      "sentBefore": false
    },
    { "id": "c-…", "section": null, "line": null, "endLine": null, "quote": "…", "comment": "…", "lost": true, "sentBefore": true }
  ],
  "sentAt": "…"
}
```

- `comments` is every comment on the report, in the order of the report; comments that lost their place come last, with `lost: true` and no `section` or lines
- `section` is the nearest heading before the selected text (`level` 0 and `heading` "" when it is above every heading). `row` is there when the text is inside a breakdown row: the row's name as shown (code marks dropped)
- `quote` is the selected text as shown on screen (without Markdown marks). `line` and `endLine` are the lines of the Markdown file on disk, 1-based, where the selection starts and ends — of the file as it is when the user sent, even if the window had not reloaded it yet
- `sentBefore` says whether that comment already went to this `target` in an earlier send, so the agent can tell what is new

Exit codes of `wait`: 0 = got some / 1 = the window is not open / 2 = `--timeout` passed / 3 = the window was closed. `watch` uses the same codes. Sends made while nobody receives are kept for the next `watch` or `wait`.

A message sent from "Edit with AI" in an older version and never taken is handed over in the new shape: its text in `instruction`, `comments` empty, and `legacySection` with the heading (and row) it was sent from.

`reportboard reply` was removed. It exits with rc 1, saying that the answer goes in the conversation.

### When the report changes

Comments are kept in `~/.reportboard/comments/` (one file per report, named by the hash of its path; `REPORTBOARD_HOME` moves `~/.reportboard`), never in the Markdown. The window does not write to the report. Reloading, reopening, or opening the same report in another window, named or not, shows the same comments. Moving or renaming the report detaches them.

When the agent rewrites the report, each comment is found again by its text and the text around it. When its text changed but its place is still there — a heading whose numbers changed ("— 51 days" → "— 49 days"), the same cell of a table (same row name, same column), the same part of a breakdown row with the same name — the comment stays there and shows "Was: …" with the old text. A comment with neither goes to "Comments that lost their place" under the title, and the top bar shows "N comments lost their place — show". From there you can attach one to the current selection ("Attach to selection") or delete it. "Delete all" next to the box's title deletes every lost comment after you confirm (Esc cancels); comments still on the report stay. A lost comment comes back by itself if its text comes back.

"Clear the change marks" in the top bar and "Read" on a mark clear the change marks only; comments are deleted one by one, apart from "Delete all" for the lost ones.

If the comments file cannot be read (broken JSON), the window does not overwrite it: a line under the top bar gives its path, and commenting stops until it is fixed. If saving or sending fails, the window says so and keeps what you wrote in the box.

Earlier versions kept conversations in `~/.reportboard/threads/`. They are no longer read; delete that folder if you do not need them.

## Keys

| Key | Action |
| --- | --- |
| `⌘⌥M` | Comment on the selected text |
| `⌘C` / `⌘V`, `⌘X`, `⌘A`, `⌘Z` / `⌘⇧Z` | Copy / paste, cut, select all, undo / redo (from the Edit menu) |
| `⌘W` | Close the window |

## Language

Window and messages are in Japanese or English: `--lang ja|en` > `REPORTBOARD_LANG` > the first language in macOS System Settings.
