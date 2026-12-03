// The text of a rendered report (lib/report.ts), as the page shows it: the HTML without its tags, entities turned into
// characters. Comments are kept as positions in this text (docs/design.md "本文の文字と位置").
//
// indexReport also puts data-o="<position>" on every block that has data-src, so the page can turn a point it selected
// (a block and the characters before it inside the block) into a position here, without making the text itself.
// It lists where the headings, table cells and breakdown rows are, for the lines and sections of a comment and for
// placing a comment again after a rewrite
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

export type Span = { start: number; end: number };
export type Block = Span & { line: number; endLine: number };
export type HeadingPlace = Span & { level: number; text: string };
export type CellPlace = Span & { row: string; column: string };
export type LedgerPart = "num" | "name" | "text";
export type LedgerPlace = Span & { row: string; part: LedgerPart | null };
export type ReportIndex = {
  html: string;
  text: string;
  blocks: Block[];
  headings: HeadingPlace[];
  cells: CellPlace[];
  // Whole rows (part null) and their parts
  ledger: LedgerPlace[];
};

export type OpeningTag = { tag: string; name: string; attrs: string; slash: string; empty: boolean };

export type HtmlWalk<E extends { tag: string }> = {
  // text: with its entities turned into characters
  text(text: string, stack: readonly E[]): void;
  // tag: lower case; name: as written; slash: "/" when self-closing. empty: a void or self-closing tag, which opens
  // nothing (element is not kept). html: what to write in place of the tag, when not the tag as it is
  open(tag: OpeningTag, stack: readonly E[]): { element: E; html?: string };
  // closed: the elements a closing tag ends, innermost first, already gone from stack; none when nothing open has its tag
  close(tag: string, closed: E[], stack: readonly E[]): void;
};

// Walks the tags and text of the HTML, keeping the open elements. Returns the HTML written and the elements left open
// at the end. Anything else in angle brackets (comments) is written as it is
export function walkHtml<E extends { tag: string }>(html: string, walk: HtmlWalk<E>): { html: string; unclosed: E[] } {
  const out: string[] = [];
  const stack: E[] = [];
  for (const part of html.split(/(<[^>]*>)/)) {
    if (part === "") continue;
    if (!part.startsWith("<")) {
      walk.text(decodeEntities(part), stack);
      out.push(part);
      continue;
    }
    const closing = /^<\/([a-zA-Z0-9]+)\s*>$/.exec(part);
    if (closing !== null) {
      const tag = closing[1].toLowerCase();
      const at = stack.findLastIndex((o) => o.tag === tag);
      walk.close(tag, at === -1 ? [] : stack.splice(at).reverse(), stack);
      out.push(part);
      continue;
    }
    const opening = /^<([a-zA-Z0-9]+)([\s\S]*?)(\/?)>$/.exec(part);
    if (opening === null) {
      out.push(part);
      continue;
    }
    const tag = opening[1].toLowerCase();
    const empty = opening[3] === "/" || VOID_TAGS.has(tag);
    const { element, html: written } = walk.open({ tag, name: opening[1], attrs: opening[2], slash: opening[3], empty }, stack);
    out.push(written ?? part);
    if (!empty) stack.push(element);
  }
  return { html: out.join(""), unclosed: stack };
}

type Open = { tag: string; attrs: string; start: number };

export function indexReport(html: string): ReportIndex {
  let text = "";
  const blocks: Block[] = [];
  const headings: HeadingPlace[] = [];
  const cells: CellPlace[] = [];
  const ledger: LedgerPlace[] = [];

  const close = (open: Open, stack: readonly Open[]) => {
    const span = { start: open.start, end: text.length };
    const src = /\sdata-src="(\d+)-(\d+)"/.exec(open.attrs);
    if (src !== null) blocks.push({ ...span, line: Number(src[1]), endLine: Number(src[2]) });
    const heading = /^h([1-6])$/.exec(open.tag);
    if (heading !== null) headings.push({ ...span, level: Number(heading[1]), text: text.slice(span.start, span.end).trim() });
    const row = attr(open.attrs, "data-row");
    const column = attr(open.attrs, "data-col");
    if ((open.tag === "td" || open.tag === "th") && row !== null && column !== null) cells.push({ ...span, row, column });
    const classes = (attr(open.attrs, "class") ?? "").split(/\s+/);
    if (open.tag === "li" && classes.includes("ledger-row") && row !== null) ledger.push({ ...span, row, part: null });
    const part: LedgerPart | null = classes.includes("ledger-value") ? "num" : classes.includes("ledger-name") ? "name" : classes.includes("ledger-lead") ? "text" : null;
    if (part !== null) {
      const owner = [...stack].reverse().find((o) => o.tag === "li" && /\bledger-row\b/.test(attr(o.attrs, "class") ?? ""));
      const name = owner === undefined ? null : attr(owner.attrs, "data-row");
      if (name !== null) ledger.push({ ...span, row: name, part });
    }
  };

  const walked = walkHtml<Open>(html, {
    text: (part) => {
      text += part;
    },
    open: ({ tag, name, attrs, slash }) => ({
      element: { tag, attrs, start: text.length },
      html: /\sdata-src="/.test(attrs) ? `<${name}${attrs} data-o="${text.length}"${slash}>` : undefined,
    }),
    close: (_, closed, stack) => {
      for (const open of closed) close(open, stack);
    },
  });
  for (const open of walked.unclosed.reverse()) close(open, []);

  const byStart = (a: Span, b: Span) => a.start - b.start || b.end - a.end;
  return { html: walked.html, text, blocks: blocks.sort(byStart), headings: headings.sort(byStart), cells: cells.sort(byStart), ledger: ledger.sort(byStart) };
}

export function blockAt(index: ReportIndex, offset: number): Block | null {
  let found: Block | null = null;
  for (const block of index.blocks) {
    if (block.start > offset) break;
    if (offset < block.end && (found === null || block.end - block.start <= found.end - found.start)) found = block;
  }
  return found;
}

// Whitespace between blocks belongs to no block, so the nearest character that is not whitespace is used
// (towards the end for the start of a selection, towards the start for its end)
export function lineAt(index: ReportIndex, offset: number, toward: "forward" | "backward"): number | null {
  let at = offset;
  const step = toward === "forward" ? 1 : -1;
  while (at >= 0 && at < index.text.length && /\s/.test(index.text[at])) at += step;
  if (at < 0 || at >= index.text.length) return null;
  const block = blockAt(index, at);
  if (block === null) return null;
  let line = block.line;
  for (let i = block.start; i < at; i++) if (index.text.charCodeAt(i) === 10) line += 1;
  return Math.min(line, block.endLine);
}

export function linesOf(index: ReportIndex, start: number, end: number): { line: number | null; endLine: number | null } {
  const line = lineAt(index, start, "forward");
  const endLine = lineAt(index, Math.max(start, end - 1), "backward");
  return { line, endLine: endLine === null || line === null ? endLine ?? line : Math.max(line, endLine) };
}

// The text of [start, end) as a person reads it. Blocks and table cells written back to back in the HTML (a heading
// and the table under it, the cells of a row) have nothing between them in the report's text: a line break goes
// between blocks and a space between cells, where no whitespace is
export function readableText(index: ReportIndex, start: number, end: number): string {
  const breaks = new Map<number, string>();
  for (const cell of index.cells) if (cell.start > start && cell.start < end) breaks.set(cell.start, " ");
  for (const block of index.blocks) {
    if (block.start <= start || block.start >= end) continue;
    // A row starts where its first cell does; the row is the longer block there
    const cell = index.cells.find((c) => c.start === block.start);
    if (cell === undefined || block.end > cell.end) breaks.set(block.start, "\n");
  }
  let out = "";
  let from = start;
  for (const at of [...breaks.keys()].sort((a, b) => a - b)) {
    out += index.text.slice(from, at);
    if (!/\s$/.test(out)) out += breaks.get(at);
    from = at;
  }
  return out + index.text.slice(from, end);
}

export function sectionAt(index: ReportIndex, offset: number): { level: number; heading: string; row?: string } {
  let heading: HeadingPlace | null = null;
  for (const h of index.headings) {
    if (h.start > offset) break;
    heading = h;
  }
  const row = index.ledger.find((r) => r.part === null && r.start <= offset && offset < r.end);
  return { level: heading?.level ?? 0, heading: heading?.text ?? "", ...(row === undefined ? {} : { row: row.row }) };
}

function attr(attrs: string, name: string): string | null {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(attrs);
  return match === null ? null : decodeEntities(match[1]);
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[name.toLowerCase()] ?? whole;
  });
}
