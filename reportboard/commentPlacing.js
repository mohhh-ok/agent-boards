"use strict";
function startComment() {
  if (commentsError) return;
  const selection = selectionNow();
  if (selection === null) return;
  draft = { selection, text: draft?.text ?? "", error: "" };
  $start.hidden = true;
  if (narrow.matches) $comments.classList.add("is-open");
  renderCards();
  const box = document.querySelector('.comment-card[data-key="draft"] textarea');
  box?.focus({ preventScroll: true });
  // The card sits level with the selection; near the bottom of the window it would be cut off, save button and all
  requestAnimationFrame(() => box?.closest(".comment-card")?.scrollIntoView({ block: "nearest" }));
}

function activate(id) {
  activeId = id;
  showActive();
  layoutCards();
}

function showActive() {
  for (const mark of $report.querySelectorAll("mark.comment-mark")) mark.classList.toggle("is-active", activeId !== null && mark.dataset.comments.split(" ").includes(activeId));
  for (const card of document.querySelectorAll(".comment-card[data-id]")) card.classList.toggle("is-active", card.dataset.id === activeId);
}

// A text inside the closed details of a row opens the row first
function jumpTo(id) {
  const marks = marksOf(id);
  if (marks.length === 0) return;
  const row = marks[0].closest(".ledger-row");
  if (row && !row.classList.contains("is-open") && row.classList.contains("has-more") && hiddenInRow(marks[0], row)) {
    setRowOpen(row, true);
    measureRows();
  }
  activate(id);
  if (narrow.matches) $comments.classList.remove("is-open");
  marks[0].scrollIntoView({ block: "center" });
}

// Whether a mark sits in the clipped part of a closed row
function hiddenInRow(mark, row) {
  const clip = mark.closest(".ledger-text, .ledger-name");
  if (!clip || row.classList.contains("is-open")) return false;
  const box = clip.getBoundingClientRect();
  const at = mark.getBoundingClientRect();
  return at.height === 0 || at.top >= box.bottom - 1 || at.bottom <= box.top;
}

// Where a comment's card goes: level with its text, or with its row when the text is in the hidden part of a closed row
function anchorTop(id) {
  const marks = marksOf(id);
  if (marks.length === 0) return null;
  const row = marks[0].closest(".ledger-row");
  const el = row && hiddenInRow(marks[0], row) ? row : marks[0];
  return el.getBoundingClientRect().top + window.scrollY;
}

function draftTop() {
  if (draft === null) return null;
  const sel = window.getSelection();
  if (sel.rangeCount > 0 && !sel.isCollapsed && $report.contains(sel.anchorNode)) {
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (rect.height > 0) {
      draft.top = rect.top + window.scrollY;
      return draft.top;
    }
  }
  return draft.top ?? null;
}

function layoutCards() {
  if (narrow.matches) {
    $cards.style.height = "";
    for (const card of $cards.children) card.style.top = "";
    return;
  }
  const base = $cards.getBoundingClientRect().top + window.scrollY;
  const items = [...$cards.children].map((card) => {
    const top = card.dataset.key === "draft" ? draftTop() : anchorTop(card.dataset.id);
    return { card, want: top === null ? 0 : Math.max(0, top - base) };
  });
  items.sort((a, b) => a.want - b.want);
  $cards.style.height = `${window.CommentCards.stackCards(items)}px`;
}

// Registered here and not in report.js: the browser calls them on its own, and may do so before this file has loaded.
// Opening a row changes the page's height without a scroll
new ResizeObserver(() => {
  updateCurrentSection();
  layoutCards();
}).observe(document.body);
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    measureRows();
    layoutCards();
  }, 100);
});

const showLost = () => {
  if (narrow.matches) $comments.classList.remove("is-open");
  document.getElementById("lost-comments")?.scrollIntoView({ block: "start" });
};
$lostJump.addEventListener("click", showLost);
document.getElementById("comments-lost").addEventListener("click", showLost);
$commentsToggle.addEventListener("click", () => $comments.classList.toggle("is-open"));
document.getElementById("comments-close").addEventListener("click", () => $comments.classList.remove("is-open"));

$report.addEventListener("click", (event) => {
  const mark = event.target.closest("mark.comment-mark");
  if (!mark || String(window.getSelection()).length > 0) return;
  const ids = mark.dataset.comments.split(" ");
  // Clicking again where several comments meet goes through them in turn
  const next = ids.includes(activeId) ? ids[(ids.indexOf(activeId) + 1) % ids.length] : ids[0];
  activate(next);
  if (narrow.matches) $comments.classList.add("is-open");
  document.querySelector(`.comment-card[data-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" });
});

$start.replaceChildren(T.comment, Object.assign(document.createElement("kbd"), { textContent: isMac ? "⌘⌥M" : "Ctrl+Alt+M" }));
$start.addEventListener("mousedown", (e) => e.preventDefault());
$start.addEventListener("click", startComment);
document.addEventListener("selectionchange", () => {
  clearTimeout(startTimer);
  startTimer = setTimeout(placeStartButton, 80);
});
let startTimer = null;
function placeStartButton() {
  const selection = commentsError ? null : selectionNow();
  if (selection === null) {
    $start.hidden = true;
    return;
  }
  const range = window.getSelection().getRangeAt(0);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
  $start.hidden = false;
  // Kept inside the report, so it does not cover the comments beside it
  const right = Math.min($report.getBoundingClientRect().right, document.documentElement.clientWidth - 8);
  const left = Math.min(last.right + window.scrollX + 6, window.scrollX + right - $start.offsetWidth);
  $start.style.left = `${Math.max(8, left)}px`;
  $start.style.top = `${last.bottom + window.scrollY + 6}px`;
}

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "w") {
    event.preventDefault();
    window.__reportboardClose();
    return;
  }
  // ⌘⌥M comments on the selection. With ⌥ held e.key is not "m", so the key is checked by its code
  if ((event.metaKey || event.ctrlKey) && event.altKey && event.code === "KeyM") {
    event.preventDefault();
    startComment();
  }
});
