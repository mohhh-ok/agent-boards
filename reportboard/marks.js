"use strict";
// ---------------- What changed since the user last cleared the marks ----------------
// The window process compares the blocks with the version the user last cleared the marks on and numbers the rewrites
// after it (lib/changeMarks.ts); the page only paints. Blocks carry data-b, the marks say which ones and in which version
const MARK_COLORS = 6;
let changed = [];
let marksVersions = [];
let changeIndex = 0;
let shownMarksVersion = null;
const $marksRow = document.getElementById("marks-row");
const $jump = document.getElementById("changes-jump");
const $legend = document.getElementById("marks-legend");
const $reset = document.getElementById("reset");
const $marksError = document.getElementById("marks-error");
const $marksAt = document.getElementById("marks-at");

// Today: the time only; another day: the date too
function versionTime(iso) {
  const date = new Date(iso);
  const locale = lang === "ja" ? "ja-JP" : "en-US";
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.toLocaleDateString(locale, { month: "numeric", day: "numeric" })} ${time}`;
}

function colorOf(v) {
  return (v - 1) % MARK_COLORS;
}

function setMarks(next) {
  if (!next) return;
  shownMarksVersion = next.marksVersion ?? null;
  $marksError.hidden = !next.marksError;
  $marksError.textContent = next.marksError ? T.marksUnreadable(next.marksError.path) : "";
  for (const el of $report.querySelectorAll(".is-changed, [data-v]")) {
    el.classList.remove("is-changed");
    delete el.dataset.v;
    delete el.dataset.c;
  }
  for (const button of $report.querySelectorAll(".mark-read, .mark-flag")) button.remove();
  for (const el of document.querySelectorAll(".is-current")) el.classList.remove("is-current");
  // A bubble stays open across a new answer about the same marks (another window recorded or read one elsewhere)
  const keep = prevShownFor && !$prevText.hidden && prevShownFor.isConnected ? { el: prevShownFor, entry: markEntries.get(prevShownFor.dataset.b) } : null;
  const marks = next.marks ?? { list: [], versions: [] };
  marksVersions = marks.versions;
  changed = [];
  markEntries = new Map();
  for (const entry of marks.list) {
    const { b, v } = entry;
    const el = $report.querySelector(`[data-b="${b}"]`);
    if (!el) continue;
    markEntries.set(String(b), entry);
    el.classList.add("is-changed");
    el.dataset.v = String(v);
    el.dataset.c = String(colorOf(v));
    // The flag with the number, which opens the earlier text. A row puts it in its first cell
    const flag = document.createElement("button");
    flag.type = "button";
    flag.className = "mark-flag";
    flag.dataset.ui = "";
    flag.dataset.v = String(v);
    flag.dataset.flag = String(b);
    flag.setAttribute("aria-label", T.prevTextOpen(v));
    flag.setAttribute("aria-expanded", "false");
    flag.title = T.prevTextOpen(v);
    (el.tagName === "TR" ? el.cells[0] : el)?.prepend(flag);
    el.closest("table")?.classList.add("keeps-mark-room");
    // "Read": its label is drawn by CSS from aria-label, so the button adds no text to the block
    const read = document.createElement("button");
    read.type = "button";
    read.className = "mark-read";
    read.dataset.ui = "";
    read.dataset.read = String(b);
    read.setAttribute("aria-label", T.markRead);
    read.title = T.markReadHint;
    (el.tagName === "TR" ? el.cells[el.cells.length - 1] : el)?.append(read);
    changed.push(el);
  }
  changeIndex = 0;
  jumpKey = null;
  $marksAt.hidden = true;
  $jump.classList.remove("is-current");
  $jump.textContent = T.changes(changed.length);
  $legend.replaceChildren(
    ...marks.versions
      .filter((ver) => ver.count > 0)
      .map((ver) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "legend-chip text-button";
        chip.dataset.c = String(colorOf(ver.n));
        chip.dataset.v = String(ver.n);
        const swatch = document.createElement("span");
        swatch.className = "legend-swatch";
        swatch.textContent = String(ver.n);
        chip.append(swatch, T.versionLegend(ver.n, versionTime(ver.at), ver.count));
        chip.title = T.versionJump;
        return chip;
      }),
  );
  $marksRow.hidden = changed.length === 0;
  if (markUndo !== null) placeUndo();
  if (keep && JSON.stringify(markEntries.get(keep.el.dataset.b)) === JSON.stringify(keep.entry)) {
    keep.el.querySelector(".mark-flag")?.setAttribute("aria-expanded", prevPinned ? "true" : "false");
    placePrevText(keep.el);
  } else closePrevText();
}
