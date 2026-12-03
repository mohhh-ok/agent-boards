// Placing reportboard's comments on the rendered report, and what the window does with them (add, edit, delete,
// attach again, send). Placing happens only here, in the window process, on the text of lib/reportText.ts, so the
// version on screen and the version on disk at send time follow the same rules (docs/design.md "付け直しの探し方").
import { createRequire } from "node:module";
import { changeComments, newCommentId, readComments, type CommentFile, type CommentPlace, type StoredComment } from "./comments.ts";
import { linesOf, readableText, sectionAt, type LedgerPlace, type ReportIndex, type Span } from "./reportText.ts";

type Anchor = { quote: string; prefix: string; suffix: string; start?: number };
type AnchorApi = {
  context(text: string, start: number, end: number): Anchor;
  bestQuote(text: string, anchor: Anchor): (Span & { matched: number }) | null;
  between(text: string, anchor: Anchor): Span | null;
};
const anchorApi = createRequire(import.meta.url)("./anchor.js") as AnchorApi;

// A quote found with this much of its context matching is taken before the place it was made in (a short quote such as
// "4.5" can be anywhere in a report)
const STRONG_CONTEXT = 4;

// What the page gets for each comment. sentAt: when it was sent to this window's name
export type PlacedComment = {
  id: string;
  start: number | null;
  end: number | null;
  lost: boolean;
  quote: string;
  originalQuote: string | null;
  body: string;
  updated: string;
  sentAt: string | null;
};

const numbersAsHash = (text: string) => text.replace(/[0-9０-９]+(?:[.,．][0-9０-９]+)*/g, "#").replace(/\s+/g, " ").trim();

function headingKey(index: ReportIndex, offset: number): CommentPlace["heading"] {
  let at = -1;
  for (let i = 0; i < index.headings.length && index.headings[i].start <= offset; i++) at = i;
  if (at === -1) return null;
  const h = index.headings[at];
  const text = numbersAsHash(h.text);
  const occurrence = index.headings.slice(0, at).filter((o) => o.level === h.level && numbersAsHash(o.text) === text).length;
  return { level: h.level, text, occurrence };
}

const sameHeading = (a: CommentPlace["heading"], b: CommentPlace["heading"]) =>
  a === null || b === null ? a === b : a.level === b.level && a.text === b.text && a.occurrence === b.occurrence;

export function placeOf(index: ReportIndex, start: number): CommentPlace {
  const heading = headingKey(index, start);
  const within = <T extends Span>(spans: T[]) => spans.filter((s) => s.start <= start && start < s.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0];
  if (index.headings.some((h) => h.start <= start && start < h.end)) return { heading, kind: "heading" };
  const cell = within(index.cells);
  if (cell !== undefined) return { heading, kind: "cell", row: numbersAsHash(cell.row), column: numbersAsHash(cell.column) };
  const part = within(index.ledger.filter((l) => l.part !== null));
  if (part !== undefined && part.part !== null) return { heading, kind: "ledger", row: numbersAsHash(part.row), part: part.part };
  return { heading, kind: null };
}

// The text of the same place in this version of the report, trimmed
function findPlace(index: ReportIndex, place: CommentPlace): Span | null {
  const trimmed = (span: Span): Span | null => {
    const text = index.text.slice(span.start, span.end);
    const lead = text.length - text.trimStart().length;
    const tail = text.length - text.trimEnd().length;
    return span.end - tail > span.start + lead ? { start: span.start + lead, end: span.end - tail } : null;
  };
  if (place.kind === "heading") {
    const heading = index.headings.find((h) => sameHeading(headingKey(index, h.start), place.heading));
    return heading === undefined ? null : trimmed(heading);
  }
  // A row moved under another heading (an item moved to another phase of an estimate) is followed only when no other
  // row in the report has its name
  const underHeadingOrOnly = <T extends Span>(found: T[]): T | undefined =>
    found.find((s) => sameHeading(headingKey(index, s.start), place.heading)) ?? (found.length === 1 ? found[0] : undefined);
  if (place.kind === "cell") {
    const cell = underHeadingOrOnly(index.cells.filter((c) => numbersAsHash(c.row) === place.row && numbersAsHash(c.column) === place.column));
    return cell === undefined ? null : trimmed(cell);
  }
  if (place.kind === "ledger") {
    const sameName = (l: LedgerPlace) => numbersAsHash(l.row) === place.row;
    const row = underHeadingOrOnly(index.ledger.filter((l) => l.part === null && sameName(l)));
    const part = row === undefined ? undefined : index.ledger.find((l) => l.part === place.part && sameName(l) && row.start <= l.start && l.end <= row.end);
    return part === undefined ? null : trimmed(part);
  }
  return null;
}

// Where a comment sits in this version: by its quote and context, then the span between its context, then the place
// it was made in, then its quote alone. how says which, and whether its text is the one first selected
export function locateComment(index: ReportIndex, comment: Pick<StoredComment, "quote" | "prefix" | "suffix" | "start" | "place">): (Span & { how: "quote" | "between" | "place" | "weak" }) | null {
  const anchor = { quote: comment.quote, prefix: comment.prefix, suffix: comment.suffix, start: comment.start };
  const quote = anchorApi.bestQuote(index.text, anchor);
  const context = comment.prefix.length + comment.suffix.length;
  if (quote !== null && quote.matched >= Math.min(STRONG_CONTEXT, context)) return { start: quote.start, end: quote.end, how: "quote" };
  const between = anchorApi.between(index.text, anchor);
  if (between !== null) return { ...between, how: "between" };
  const place = findPlace(index, comment.place);
  if (place !== null) return { ...place, how: "place" };
  if (quote !== null) return { start: quote.start, end: quote.end, how: "weak" };
  return null;
}

// The comments as the page shows them, in the order of the report and the lost ones last. The comments that moved get
// their new quote, context and position written back under the lock (a comment edited or deleted meanwhile is left as is)
export function placeComments(params: { home: string; reportPath: string; index: ReportIndex; target: string | null; data?: CommentFile }): PlacedComment[] {
  const { home, reportPath, index, target } = params;
  const data = params.data ?? readComments(home, reportPath);
  const moved = new Map<string, Partial<StoredComment>>();
  const placed = data.comments.map((comment): PlacedComment => {
    const found = locateComment(index, comment);
    const shown = {
      id: comment.id,
      body: comment.body,
      updated: comment.updated,
      sentAt: target === null ? null : (comment.sentTo[target] ?? null),
    };
    if (found === null) return { ...shown, start: null, end: null, lost: true, quote: comment.quote, originalQuote: comment.originalQuote ?? null };
    const next = anchorApi.context(index.text, found.start, found.end);
    const originalQuote = (found.how === "place" || found.how === "between") && next.quote !== comment.quote ? (comment.originalQuote ?? comment.quote) : comment.originalQuote;
    if (next.quote !== comment.quote || next.prefix !== comment.prefix || next.suffix !== comment.suffix || found.start !== comment.start || originalQuote !== comment.originalQuote) {
      moved.set(comment.id, { ...next, start: found.start, ...(originalQuote === undefined ? {} : { originalQuote }), updated: comment.updated });
    }
    return { ...shown, start: found.start, end: found.end, lost: false, quote: readableText(index, found.start, found.end), originalQuote: originalQuote ?? null };
  });
  if (moved.size > 0) {
    try {
      changeComments(home, reportPath, (latest) => {
        for (const comment of latest.comments) {
          const change = moved.get(comment.id);
          if (change === undefined || change.updated !== comment.updated) continue;
          const { updated: _, ...anchor } = change;
          Object.assign(comment, anchor);
        }
      });
    } catch (error) {
      // Only the next search starts from an older version; nothing the user wrote is lost
      console.error(`could not save where the comments moved: ${(error as Error).message}`);
    }
  }
  return placed.sort((a, b) => (a.lost === b.lost ? (a.start ?? 0) - (b.start ?? 0) : a.lost ? 1 : -1));
}

// A selection made on the page. shownMatches: the page shows the version index was made from, so its positions can be
// used as they are; otherwise the selection is found again in this version by its text
export type Selection = { start: number; end: number; quote: string; prefix: string; suffix: string };

function anchorFor(index: ReportIndex, selection: Selection, shownMatches: boolean): Pick<StoredComment, "quote" | "prefix" | "suffix" | "start" | "place"> | null {
  let span: Span | null = { start: selection.start, end: selection.end };
  if (!shownMatches || index.text.slice(selection.start, selection.end) !== selection.quote) {
    span = anchorApi.bestQuote(index.text, { ...selection }) ?? anchorApi.between(index.text, { ...selection });
  }
  if (span === null || span.end <= span.start) return null;
  return { ...anchorApi.context(index.text, span.start, span.end), start: span.start, place: placeOf(index, span.start) };
}

export class SelectionGone extends Error {
  constructor() {
    super("the selected text is no longer in the report");
  }
}

export function addComment(params: { home: string; reportPath: string; index: ReportIndex; selection: Selection; shownMatches: boolean; body: string; now?: Date }): string {
  const anchor = anchorFor(params.index, params.selection, params.shownMatches);
  if (anchor === null) throw new SelectionGone();
  const at = (params.now ?? new Date()).toISOString();
  const id = newCommentId();
  changeComments(params.home, params.reportPath, (data) => {
    data.comments.push({ id, ...anchor, body: params.body, created: at, updated: at, sentTo: {} });
  });
  return id;
}

// A changed text has not been sent anywhere, so the send marks go
export function editComment(params: { home: string; reportPath: string; id: string; body: string; now?: Date }): boolean {
  return changeComments(params.home, params.reportPath, (data) => {
    const comment = data.comments.find((c) => c.id === params.id);
    if (comment === undefined) return false;
    if (comment.body === params.body) return true;
    comment.body = params.body;
    comment.updated = (params.now ?? new Date()).toISOString();
    comment.sentTo = {};
    return true;
  });
}

export function removeComment(params: { home: string; reportPath: string; id: string }): void {
  changeComments(params.home, params.reportPath, (data) => {
    data.comments = data.comments.filter((c) => c.id !== params.id);
    if (data.comments.length === 0) data.sends = {};
  });
}

// A comment that lost its place, put on the current selection
export function reattachComment(params: { home: string; reportPath: string; index: ReportIndex; id: string; selection: Selection; shownMatches: boolean }): boolean {
  const anchor = anchorFor(params.index, params.selection, params.shownMatches);
  if (anchor === null) throw new SelectionGone();
  return changeComments(params.home, params.reportPath, (data) => {
    const comment = data.comments.find((c) => c.id === params.id);
    if (comment === undefined) return false;
    Object.assign(comment, anchor);
    delete comment.originalQuote;
    return true;
  });
}

// One comment as `wait` / `watch` print it (docs/design.md "watch・wait が出す JSON")
export type SentComment = {
  id: string;
  section: { level: number; heading: string; row?: string } | null;
  line: number | null;
  endLine: number | null;
  quote: string;
  comment: string;
  lost?: true;
  sentBefore: boolean;
};

const visibleQuote = (text: string) => text.trim().replace(/\s*\n\s*/g, "\n");

// The comments placed on index (the Markdown on disk at send time), as they are sent to the window name target
export function commentsToSend(params: { home: string; reportPath: string; index: ReportIndex; target: string }): { comments: SentComment[]; updated: Map<string, string> } {
  const data = readComments(params.home, params.reportPath);
  const placed = placeComments({ ...params, data });
  const byId = new Map(data.comments.map((c) => [c.id, c]));
  const updated = new Map<string, string>();
  const comments = placed.map((p): SentComment => {
    const stored = byId.get(p.id) as StoredComment;
    updated.set(p.id, stored.updated);
    const sentBefore = stored.sentTo[params.target] !== undefined;
    if (p.lost || p.start === null || p.end === null) return { id: p.id, section: null, line: null, endLine: null, quote: visibleQuote(p.quote), comment: stored.body, lost: true, sentBefore };
    return { id: p.id, section: sectionAt(params.index, p.start), ...linesOf(params.index, p.start, p.end), quote: visibleQuote(readableText(params.index, p.start, p.end)), comment: stored.body, sentBefore };
  });
  return { comments, updated };
}

// `wait` / `watch` may take the send before markSent runs (it polls every 300 ms), so whichever of markSent and
// markReceived comes second keeps what the first wrote
export function markSent(params: { home: string; reportPath: string; target: string; sendId: string; at: string; updated: Map<string, string> }): void {
  changeComments(params.home, params.reportPath, (data) => {
    for (const comment of data.comments) {
      // A comment sent before keeps its first time, so the user can tell what this send added
      if (params.updated.get(comment.id) === comment.updated) comment.sentTo[params.target] ??= params.at;
    }
    const before = data.sends[params.target];
    const receivedAt = before?.id === params.sendId ? before.receivedAt : undefined;
    data.sends[params.target] = { id: params.sendId, at: params.at, ...(receivedAt === undefined ? {} : { receivedAt }) };
  });
}

// at: when the send was made. A send older than the one recorded is not the latest and is not noted
export function markReceived(params: { home: string; reportPath: string; target: string; sendId: string; at: string; now?: Date }): void {
  changeComments(params.home, params.reportPath, (data) => {
    const send = data.sends[params.target];
    const receivedAt = (params.now ?? new Date()).toISOString();
    if (send !== undefined && send.id === params.sendId) send.receivedAt = receivedAt;
    else if (send === undefined || send.at < params.at) data.sends[params.target] = { id: params.sendId, at: params.at, receivedAt };
  });
}
