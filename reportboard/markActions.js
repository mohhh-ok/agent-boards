"use strict";
// Each press goes to the next mark, in the order of the report. The mark gone to keeps an outline, the entry pressed
// stays pressed and "2 / 6" stands after the version entries (there, it moves no entry), so a press shows even when the
// mark was already on screen
let jumpKey = null;
function jumpToMark(list, key, from) {
  if (key !== jumpKey) changeIndex = 0;
  jumpKey = key;
  if (list.length === 0) return;
  const at = changeIndex % list.length;
  const el = list[at];
  el.scrollIntoView({ block: "center" });
  for (const other of document.querySelectorAll(".is-current")) other.classList.remove("is-current");
  el.classList.add("is-current");
  from.classList.add("is-current");
  $marksAt.textContent = T.markAt(at + 1, list.length, key === "all" ? null : key);
  $marksAt.hidden = false;
  changeIndex += 1;
}

$jump.addEventListener("click", () => jumpToMark(changed, "all", $jump));
$legend.addEventListener("click", (event) => {
  const chip = event.target.closest(".legend-chip");
  if (!chip) return;
  jumpToMark(changed.filter((el) => el.dataset.v === chip.dataset.v), chip.dataset.v, chip);
});

// After "Read", for a while: "Undo" where "Read" was, so it is where the user is looking
const UNDO_MS = 15000;
let markUndo = null;
let markUndoTimer = null;
function placeUndo() {
  for (const el of $report.querySelectorAll(".has-undo")) el.classList.remove("has-undo");
  for (const button of $report.querySelectorAll(".mark-unread")) button.remove();
  if (markUndo === null) return;
  const el = $report.querySelector(`[data-b="${markUndo.b}"]`);
  if (!el || el.classList.contains("is-changed")) return;
  el.classList.add("has-undo");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mark-read mark-unread";
  button.dataset.ui = "";
  button.setAttribute("aria-label", T.markUndo);
  button.title = T.markUndoHint;
  (el.tagName === "TR" ? el.cells[el.cells.length - 1] : el)?.append(button);
}
function offerUndo(undo, b) {
  clearTimeout(markUndoTimer);
  markUndo = undo?.length ? { undo, b } : null;
  placeUndo();
  if (markUndo) markUndoTimer = setTimeout(() => offerUndo(null), UNDO_MS);
}
async function takeBackRead() {
  const undo = markUndo?.undo;
  offerUndo(null);
  if (!undo) return;
  try {
    const result = await window.__reportboardUnreadMark(undo, shownStamp);
    if (!result.ok) {
      flashStatus(result.error === "changed" ? T.markUndoChanged : result.error === "unreadable" ? T.marksUnreadable(result.path) : T.marksClearFailed(result.error));
      return;
    }
    setMarks(result);
    flashStatus(T.markUndone);
  } catch (error) {
    flashStatus(T.marksClearFailed(error?.message ?? String(error)));
  }
}

$report.addEventListener("click", async (event) => {
  const button = event.target.closest?.(".mark-read");
  if (!button) return;
  event.stopPropagation();
  if (button.classList.contains("mark-unread")) {
    takeBackRead();
    return;
  }
  button.disabled = true;
  try {
    const result = await window.__reportboardReadMark(Number(button.dataset.read), shownStamp);
    if (!result.ok) {
      flashStatus(result.error === "changed" ? T.marksClearChanged : result.error === "unreadable" ? T.marksUnreadable(result.path) : T.marksClearFailed(result.error));
      return;
    }
    setMarks(result);
    flashStatus(T.markReadDone);
    offerUndo(result.undo, Number(button.dataset.read));
  } catch (error) {
    flashStatus(T.marksClearFailed(error?.message ?? String(error)));
  } finally {
    button.disabled = false;
  }
}, true);

// With "Read" on each mark, the seen version moves forward only there and here. Nothing is asked: the marks cannot come back, but the report itself is
// not touched, and the window says what happened
$reset.addEventListener("click", async () => {
  $reset.disabled = true;
  try {
    const result = await window.__reportboardClearMarks(shownStamp);
    if (!result.ok) {
      if (result.error === "unreadable") setMarks({ marks: null, marksError: { path: result.path }, marksVersion: shownMarksVersion });
      flashStatus(result.error === "changed" ? T.marksClearChanged : result.error === "unreadable" ? T.marksUnreadable(result.path) : T.marksClearFailed(result.error));
      return;
    }
    setMarks(result);
    flashStatus(T.marksCleared);
    offerUndo(null);
  } catch (error) {
    flashStatus(T.marksClearFailed(error?.message ?? String(error)));
  } finally {
    $reset.disabled = false;
  }
});
