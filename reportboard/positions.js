"use strict";
// ---------------- Positions in the report's text ----------------
// The window process gives each block of the report data-o, its position in the report's text. A point on the page is
// the innermost such block plus the characters before it inside the block (what the page added, data-ui, not counted)

// Every text node of the report with its position, in document order. Text outside any block (the whitespace
// between them) has none
function textNodes() {
  const found = [];
  const counted = new Map();
  const walker = document.createTreeWalker($report, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.parentElement.closest("[data-ui]")) continue;
    const blocks = [];
    for (let el = node.parentElement.closest("[data-o]"); el !== null && $report.contains(el); el = el.parentElement.closest("[data-o]")) blocks.push(el);
    if (blocks.length === 0) continue;
    const inner = blocks[0];
    found.push({ node, start: Number(inner.dataset.o) + (counted.get(inner) ?? 0) });
    for (const block of blocks) counted.set(block, (counted.get(block) ?? 0) + node.data.length);
  }
  return found;
}

// A DOM point (container, offset) as a position in the report's text. side: which way to look when the point is
// between blocks
function positionOf(nodes, container, offset, side) {
  if (container.nodeType === Node.TEXT_NODE) {
    const entry = nodes.find((n) => n.node === container);
    if (entry) return entry.start + offset;
  }
  // An element point or text between blocks: the nearest text in that direction
  const probe = document.createRange();
  probe.setStart(container, offset);
  if (side === "start") {
    const next = nodes.find((n) => probe.comparePoint(n.node, 0) >= 0);
    return next ? next.start : null;
  }
  const before = nodes.filter((n) => probe.comparePoint(n.node, n.node.data.length) <= 0).pop();
  return before ? before.start + before.node.data.length : null;
}

// The current selection inside the report, as { start, end, quote, prefix, suffix }, or null
function selectionNow() {
  const sel = window.getSelection();
  if (sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!$report.contains(range.commonAncestorContainer) || range.commonAncestorContainer.parentElement?.closest?.("[data-ui]")) return null;
  const nodes = textNodes();
  const start = positionOf(nodes, range.startContainer, range.startOffset, "start");
  const end = positionOf(nodes, range.endContainer, range.endOffset, "end");
  if (start === null || end === null || end <= start) return null;
  const quote = reportText.slice(start, end);
  if (quote.trim() === "") return null;
  return { start, end, quote, prefix: reportText.slice(Math.max(0, start - 32), start), suffix: reportText.slice(end, end + 32) };
}

// The report's text of [start, end) as a person reads it (lib/readable.js)
function readableQuote(start, end) {
  const starts = [...$report.querySelectorAll("[data-o]")].map((el) => ({ at: Number(el.dataset.o), cell: el.tagName === "TD" || el.tagName === "TH" }));
  return Readable.readableJoin(reportText, start, end, starts);
}

// Wrap the text of each placed comment in <mark>. Overlapping comments share a mark (data-comments lists them)
// The marks last painted, and on which rendering of the report (its first element is new after each rendering)
let painted = { sig: "", first: null };
function paintMarks() {
  // Taking the marks off reflows the text: a line can get shorter for a moment, and at the end of the page the browser
  // then scrolls up. A send or a poll that leaves the marks as they are must not touch them; when they do change, the
  // scroll position is put back
  const sig = JSON.stringify(comments.filter((c) => !c.lost).map((c) => [c.id, c.start, c.end]));
  if (sig === painted.sig && $report.firstElementChild === painted.first) {
    showActive();
    return;
  }
  const scrollY = window.scrollY;
  repaintMarks();
  painted = { sig, first: $report.firstElementChild };
  if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
}

function repaintMarks() {
  for (const mark of [...$report.querySelectorAll("mark.comment-mark")]) {
    const parent = mark.parentNode;
    mark.replaceWith(...mark.childNodes);
    parent.normalize();
  }
  const placed = comments.filter((c) => !c.lost);
  if (placed.length === 0) return;
  for (const { node, start } of textNodes()) {
    const end = start + node.data.length;
    const cuts = new Set([start, end]);
    for (const c of placed) {
      if (c.start > start && c.start < end) cuts.add(c.start);
      if (c.end > start && c.end < end) cuts.add(c.end);
    }
    const points = [...cuts].sort((a, b) => a - b);
    const pieces = [];
    let current = node;
    let from = start;
    for (const cut of points.slice(1, -1)) {
      const tail = current.splitText(cut - from);
      pieces.push({ node: current, from, to: cut });
      current = tail;
      from = cut;
    }
    pieces.push({ node: current, from, to: end });
    for (const piece of pieces) {
      const ids = placed.filter((c) => c.start <= piece.from && piece.to <= c.end).map((c) => c.id);
      if (ids.length === 0 || piece.node.data.trim() === "") continue;
      const mark = document.createElement("mark");
      mark.className = "comment-mark";
      mark.dataset.comments = ids.join(" ");
      piece.node.replaceWith(mark);
      mark.append(piece.node);
    }
  }
  showActive();
}

function marksOf(id) {
  return [...$report.querySelectorAll("mark.comment-mark")].filter((m) => m.dataset.comments.split(" ").includes(id));
}
