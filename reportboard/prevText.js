"use strict";
// The earlier text of a mark: what the block was when the user last saw it. Opens after the pointer rests on a marked
// block, and stays open from a press on the flag (for touch and the keyboard). One bubble, outside the report, so it is
// never in the report's text
let markEntries = new Map();
const $prevText = document.createElement("div");
$prevText.className = "prev-text";
$prevText.dataset.ui = "";
$prevText.setAttribute("role", "dialog");
$prevText.hidden = true;
document.body.append($prevText);
const PREV_OPEN_MS = 400;
const PREV_CLOSE_MS = 200;
let prevShownFor = null;
let prevPinned = false;
let prevOpenTimer = null;
let prevCloseTimer = null;

function closePrevText() {
  clearTimeout(prevOpenTimer);
  clearTimeout(prevCloseTimer);
  $prevText.hidden = true;
  prevShownFor = null;
  prevPinned = false;
  for (const flag of $report.querySelectorAll('.mark-flag[aria-expanded="true"]')) flag.setAttribute("aria-expanded", "false");
}

function openPrevText(el, pinned) {
  const entry = markEntries.get(el.dataset.b);
  if (!entry) return;
  clearTimeout(prevOpenTimer);
  clearTimeout(prevCloseTimer);
  if (prevShownFor === el && $prevText.hidden === false) {
    prevPinned ||= pinned;
    if (pinned) el.querySelector(".mark-flag")?.setAttribute("aria-expanded", "true");
    return;
  }
  closePrevText();
  const head = document.createElement("div");
  head.className = "prev-text-head";
  const version = document.createElement("span");
  version.className = "prev-text-version";
  version.textContent = T.prevTextVersion(entry.v);
  const label = document.createElement("span");
  label.textContent = T.prevTextLabel;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "prev-text-close";
  close.setAttribute("aria-label", T.close);
  close.title = T.prevTextCloseHint;
  head.append(version, label, close);
  let body = document.createElement("p");
  body.className = "prev-text-body";
  if (!Object.hasOwn(entry, "before")) {
    body.classList.add("is-note");
    body.textContent = T.prevTextUnknown;
  } else if (entry.before === null) {
    body.classList.add("is-note");
    body.textContent = T.prevTextAdded;
  } else if (el.tagName === "TR") body = prevRow(el, entry);
  else body.append(...changedText(entry.before, entry.now ?? ""));
  // What the two marks mean, only when there are marks
  const key = document.createElement("span");
  key.className = "prev-text-key";
  for (const [selector, tag, className, text] of [[".prev-gone", "del", "prev-gone", T.prevTextGoneKey], [".prev-added", "ins", "prev-added", T.prevTextAddedKey]]) {
    if (!body.querySelector(selector)) continue;
    const sample = document.createElement(tag);
    sample.className = className;
    sample.textContent = text;
    key.append(sample);
  }
  if (key.childElementCount > 0) {
    close.before(key);
    label.textContent = T.prevTextDiffLabel;
  }
  const scroll = document.createElement("div");
  scroll.className = "prev-text-scroll";
  scroll.append(body);
  $prevText.replaceChildren(head, scroll);
  $prevText.dataset.c = el.dataset.c;
  $prevText.setAttribute("aria-label", T.prevTextVersion(entry.v));
  $prevText.hidden = false;
  placePrevText(el);
  prevShownFor = el;
  prevPinned = pinned;
  el.querySelector(".mark-flag")?.setAttribute("aria-expanded", pinned ? "true" : "false");
}

// A table row's earlier text as a small table under the table's own column heads, each cell compared with the row's
// cell now
const CELL_SEP = " │ ";
function prevRow(el, entry) {
  const cells = entry.before.split(CELL_SEP);
  const now = (entry.now ?? "").split(CELL_SEP);
  const heads = [...(el.closest("table")?.querySelectorAll("thead th") ?? [])].map((th) => th.textContent.trim());
  const table = document.createElement("table");
  table.className = "prev-text-row";
  const row = (tag, fill) => {
    const tr = document.createElement("tr");
    cells.forEach((cell, i) => {
      const td = document.createElement(tag);
      fill(td, cell, i);
      tr.append(td);
    });
    return tr;
  };
  if (heads.length > 0) {
    const thead = document.createElement("thead");
    thead.append(row("th", (th, _, i) => (th.textContent = heads[i] ?? "")));
    table.append(thead);
  }
  const tbody = document.createElement("tbody");
  tbody.append(row("td", (td, cell, i) => td.append(...changedText(cell, now[i] ?? "", null))));
  table.append(tbody);
  return table;
}

// The earlier text with what is gone from it (deleted or replaced) marked, word by word for Latin text and numbers
// (14.5 is one word) and character by character otherwise. A single character left between two gone parts is taken in
// with them: in Japanese a rewritten phrase often shares a stray character with the new one, which would cut the mark.
// Plain when more than half of it changed (nearly all marked reads worse) or when it is too long to compare quickly
const DIFF_MAX_CELLS = 1_000_000;
const DIFF_TOKENS = /[A-Za-z0-9_]+(?:[.,][0-9]+)*|\s+|[^]/gu;
function changedText(before, now, whole = before) {
  const a = before.match(DIFF_TOKENS) ?? [];
  const b = now.match(DIFF_TOKENS) ?? [];
  const match = a.length === 0 ? null : Lcs.lcsMatch(a, b, DIFF_MAX_CELLS);
  if (match === null) return [before];
  // ops: the earlier text and the words added, in order: "=" kept, "-" gone, "+" added
  const ops = [];
  let i = 0;
  for (let j = 0; j <= b.length; j++) {
    const until = j < b.length ? match[j] : a.length;
    if (until === -1) {
      ops.push({ op: "+", t: b[j] });
      continue;
    }
    while (i < until) ops.push({ op: "-", t: a[i++] });
    if (j < b.length) ops.push({ op: "=", t: a[i++] });
  }
  // A single character or a space kept between two changes is taken into them, so the mark is not cut
  const changeAt = (k) => k >= 0 && k < ops.length && ops[k].op !== "=";
  for (let k = 1; k < ops.length - 1; k++) {
    const { op, t } = ops[k];
    if (op !== "=" || !(t.length === 1 || /^\s+$/.test(t))) continue;
    const back = k - 1;
    const ahead = k + 1;
    if (!changeAt(back) || !changeAt(ahead)) continue;
    ops.splice(k, 1, { op: "-", t }, { op: "+", t });
    k++;
  }
  const length = (kind) => ops.reduce((n, o) => n + (o.op === kind && !/^\s+$/.test(o.t) ? o.t.length : 0), 0);
  const gone = length("-");
  const added = length("+");
  if (gone + added === 0) return [before];
  if (whole !== null && (gone + added) * 2 > (before + now).replace(/\s+/g, "").length) return [before];
  // Within a run of changes, what is gone comes first, then what was added in its place
  const out = [];
  let kept = "";
  let del = "";
  let ins = "";
  const mark = (tag, className, text) => {
    if (text.trim() === "") return text;
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  };
  const flush = () => {
    if (del !== "") out.push(mark("del", "prev-gone", del));
    if (ins !== "") out.push(mark("ins", "prev-added", ins));
    del = "";
    ins = "";
  };
  for (const { op, t } of ops) {
    if (op === "=") {
      flush();
      kept += t;
      continue;
    }
    if (kept !== "") out.push(kept);
    kept = "";
    if (op === "-") del += t;
    else ins += t;
  }
  flush();
  if (kept !== "") out.push(kept);
  return out;
}

// Under the block, its left edge with the block's (a row's with its table's); above it when only that fits
function placePrevText(el) {
  const block = (el.tagName === "TR" ? el.closest("table") : el).getBoundingClientRect();
  const row = el.getBoundingClientRect();
  const column = $report.getBoundingClientRect();
  const width = Math.min(column.width, 40 * parseFloat(getComputedStyle($prevText).fontSize));
  $prevText.style.width = `${width}px`;
  const left = Math.max(8, Math.min(block.left, document.documentElement.clientWidth - width - 8));
  $prevText.style.left = `${left + window.scrollX}px`;
  const height = $prevText.offsetHeight;
  const gap = 10;
  const above = window.innerHeight - row.bottom - gap < height && row.top - gap - height >= 0;
  $prevText.classList.toggle("is-above", above);
  const top = above ? row.top - gap - height : row.bottom + gap;
  $prevText.style.top = `${top + window.scrollY}px`;
}

function markedBlockOf(target) {
  const el = target?.closest?.(".is-changed");
  return el && $report.contains(el) ? el : null;
}

$report.addEventListener("mouseover", (event) => {
  const el = markedBlockOf(event.target);
  if (!el) return;
  clearTimeout(prevCloseTimer);
  if (prevShownFor === el || prevPinned) return;
  clearTimeout(prevOpenTimer);
  // Not while the user is selecting text or holding a button down
  if (event.buttons !== 0) return;
  prevOpenTimer = setTimeout(() => {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    openPrevText(el, false);
  }, PREV_OPEN_MS);
});
function leavePrevText(event) {
  const to = event.relatedTarget;
  if (to && (to === $prevText || $prevText.contains(to) || (prevShownFor && prevShownFor.contains(to)))) return;
  if (!prevShownFor || markedBlockOf(to) !== prevShownFor) clearTimeout(prevOpenTimer);
  if (prevPinned || $prevText.hidden) return;
  clearTimeout(prevCloseTimer);
  prevCloseTimer = setTimeout(closePrevText, PREV_CLOSE_MS);
}
$report.addEventListener("mouseout", leavePrevText);
$prevText.addEventListener("mouseout", leavePrevText);
$prevText.addEventListener("mouseover", () => clearTimeout(prevCloseTimer));
$prevText.addEventListener("click", (event) => {
  if (!event.target.closest?.(".prev-text-close")) return;
  const flag = prevShownFor?.querySelector(".mark-flag");
  closePrevText();
  flag?.focus();
});
$report.addEventListener("mousedown", () => clearTimeout(prevOpenTimer));

$report.addEventListener("click", (event) => {
  const flag = event.target.closest?.(".mark-flag");
  if (!flag) return;
  event.stopPropagation();
  const el = $report.querySelector(`[data-b="${flag.dataset.flag}"]`);
  if (!el) return;
  if (prevShownFor === el && prevPinned) closePrevText();
  else openPrevText(el, true);
}, true);
document.addEventListener("mousedown", (event) => {
  if ($prevText.hidden || !prevPinned) return;
  if ($prevText.contains(event.target) || event.target.closest?.(".mark-flag")) return;
  closePrevText();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || $prevText.hidden) return;
  const flag = prevShownFor?.querySelector(".mark-flag");
  closePrevText();
  if (flag && document.activeElement && $prevText.contains(document.activeElement)) flag.focus();
});
window.addEventListener("resize", () => {
  if (prevShownFor && !$prevText.hidden) placePrevText(prevShownFor);
});
