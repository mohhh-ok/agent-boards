import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type HTMLTextAreaElement, Window } from "happy-dom";
import { createReportWindow } from "../reportboard.ts";
import { commentsPath } from "../lib/files.ts";
import { pageWithScripts } from "../scripts/inline-scripts.ts";

// The page script of reportboard.html, run in happy-dom. The bound functions call the window process's own code
// (createReportWindow) on a real file, with the comments kept in a temporary directory. happy-dom has no layout, so no
// row counts as clipped and cards are not placed by height
const PAGE = pageWithScripts("reportboard.html", { joinScriptsIn: "reportboard/" });
const STUBS = `<script>
for (const name of ["__reportboardLoad", "__reportboardReady", "__reportboardPoll", "__reportboardComment", "__reportboardSendComments", "__reportboardClearMarks", "__reportboardReadMark", "__reportboardUnreadMark", "__reportboardLog", "__reportboardOpen", "__reportboardClose"]) {
  window[name] = async (...args) => JSON.parse(JSON.stringify(window.__api[name](...args) ?? null));
}
</script>`;
const windows: Window[] = [];
const dirs: string[] = [];
const outboxes: string[] = [];

afterEach(async () => {
  for (const window of windows.splice(0)) await window.happyDOM.close();
  for (const dir of dirs.splice(0)) {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
  for (const dir of outboxes.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await Bun.sleep(10);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// same: another window on the report of an open page (the same file and home)
async function openPage(md: string, options: { target?: string | null; same?: { path: string; home: string } } = {}) {
  let path: string;
  let home: string;
  if (options.same) ({ path, home } = options.same);
  else {
    const dir = mkdtempSync(join(tmpdir(), "rb-page-"));
    dirs.push(dir);
    path = join(dir, "report.md");
    writeFileSync(path, md);
    home = join(dir, "home");
  }
  const target = options.target === undefined ? `test-${process.pid}-${Math.random().toString(16).slice(2, 8)}` : options.target;
  if (target !== null) outboxes.push(join(`/tmp/reportboard-${process.getuid?.() ?? 0}`, "outbox", target));
  const api = createReportWindow({ target, home });
  const logs: string[] = [];
  const window = new Window({
    url: "http://localhost/?rid=test&lang=en",
    settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
  });
  windows.push(window);
  (window as unknown as { __api: Record<string, (...a: never[]) => unknown> }).__api = {
    __reportboardLoad: () => api.open(path),
    __reportboardReady: () => null,
    __reportboardPoll: (shown, shownComments, shownMarks) => ({ replaceUrl: null, ...api.poll(shown, shownComments, shownMarks) }),
    __reportboardComment: (request) => api.comment(request),
    __reportboardSendComments: (payload) => api.send(payload),
    __reportboardClearMarks: (shown) => api.clearChangeMarks(shown),
    __reportboardReadMark: (b, shown) => api.readChangeMark(b, shown),
    __reportboardUnreadMark: (undo, shown) => api.unreadChangeMark(undo, shown),
    __reportboardLog: (text) => {
      logs.push(text);
      return null;
    },
    __reportboardOpen: () => ({ ok: false }),
    __reportboardClose: () => null,
  };
  window.document.write(PAGE.replace("<script>", `${STUBS}\n<script>`));
  const document = window.document;
  await until(() => document.querySelector("#report [data-o], .message.is-error") !== null, "the first rendering");
  return { window, document, path, home, target, api, logs };
}

type Page = Awaited<ReturnType<typeof openPage>>;

// Select the text quote (the n-th occurrence inside selector) as a user would, then press ⌘⌥M
function select(page: Page, selector: string, quote: string, endSelector?: string, endQuote?: string) {
  const { document, window } = page;
  const find = (sel: string, text: string) => {
    for (const el of document.querySelectorAll(sel)) {
      const walker = document.createTreeWalker(el, window.NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const at = (node as unknown as Text).data.indexOf(text);
        if (at !== -1) return { node, at };
      }
    }
    throw new Error(`not on the page: ${text}`);
  };
  const a = find(selector, quote);
  const b = endSelector === undefined ? a : find(endSelector, endQuote as string);
  const range = document.createRange();
  range.setStart(a.node, a.at);
  range.setEnd(b.node, b.at + (endQuote ?? quote).length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

async function addComment(page: Page, body: string) {
  const { document, window } = page;
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "µ", code: "KeyM", metaKey: true, altKey: true, bubbles: true }));
  const box = document.querySelector('.comment-card[data-key="draft"] textarea') as HTMLTextAreaElement;
  expect(box).not.toBeNull();
  box.value = body;
  box.dispatchEvent(new window.Event("input", { bubbles: true }));
  box.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await until(() => document.querySelector('.comment-card[data-key="draft"]') === null, "the comment to be saved");
}

const cards = (page: Page) => [...page.document.querySelectorAll("#comment-cards .comment-card")].map((c) => c.querySelector(".comment-body")?.textContent);
const marked = (page: Page) => [...page.document.querySelectorAll("mark.comment-mark")].map((m) => m.textContent).join("|");

const REPORT = [
  "# Estimate",
  "",
  "The work splits into two parts and takes about two months.",
  "",
  "## Breakdown — 51 days",
  "",
  "- A. Camera check — 4.5 days. Setup and the adapter",
  "  - Setup 0.5",
  "  - Adapter 0.5",
  "",
  "  > Assumes the existing form",
  "- B. Selfie capture — 9 days",
  "",
  "| Item | Days |",
  "|---|---|",
  "| Screens | 4.5 |",
  "| Total | 4.5 |",
  "",
  "```sh",
  "bun test",
  "```",
  "",
].join("\n");

describe("commenting on the report", () => {
  test.each([
    ["a paragraph", "#report p", "two parts"],
    ["a heading", "#report h2", "51 days"],
    ["a table cell", "#report td", "Screens"],
    ["the number of a breakdown row", "#report .ledger-num", "4.5"],
    ["the name of a breakdown row", "#report .ledger-name", "Selfie"],
    ["an item in a row's details", "#report .ledger-body li", "Adapter"],
    ["a note in a row's details", "#report .ledger-body blockquote", "existing form"],
    ["code", "#report pre", "bun test"],
  ])("on %s: saved, marked and shown again when the window opens again", async (_, selector, quote) => {
    const page = await openPage(REPORT);
    select(page, selector, quote);
    await addComment(page, "Look at this");
    expect(cards(page)).toEqual(["Look at this"]);
    expect(marked(page)).toBe(quote);
    // Opened again (another window on the same report): the same comment on the same text
    const again = createReportWindow({ target: null, home: page.home }).open(page.path);
    expect(again.comments.map((c) => [c.body, again.text.slice(c.start ?? 0, c.end ?? 0)])).toEqual([["Look at this", quote]]);
  });

  test("a selection across blocks is one comment", async () => {
    const page = await openPage(REPORT);
    select(page, "#report h2", "Breakdown", "#report .ledger-name", "Camera");
    await addComment(page, "From the heading to the first row");
    expect(cards(page)).toEqual(["From the heading to the first row"]);
    expect(marked(page)).toContain("Breakdown");
    expect(marked(page)).toContain("Camera");
  });

  test("Esc drops the comment being written; Shift+Enter is a new line", async () => {
    const page = await openPage(REPORT);
    const { document, window } = page;
    select(page, "#report p", "two parts");
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "µ", code: "KeyM", metaKey: true, altKey: true, bubbles: true }));
    const box = () => document.querySelector('.comment-card[data-key="draft"] textarea') as HTMLTextAreaElement | null;
    box()!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
    expect(box()).not.toBeNull();
    box()!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(box()).toBeNull();
    expect(existsSync(commentsPath(page.home, page.path))).toBe(false);
  });

  test("a comment's text can be changed and the comment deleted", async () => {
    const page = await openPage(REPORT);
    const { document, window } = page;
    select(page, "#report p", "two parts");
    await addComment(page, "First");
    (document.querySelector(".comment-body") as unknown as HTMLElement).click();
    const box = document.querySelector("#comment-cards textarea") as HTMLTextAreaElement;
    box.value = "Second";
    box.dispatchEvent(new window.Event("input", { bubbles: true }));
    box.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => cards(page)[0] === "Second", "the changed text");
    const remove = [...document.querySelectorAll(".comment-foot .text-button")].find((b) => b.textContent === "Delete") as unknown as HTMLElement;
    remove.click();
    await until(() => cards(page).length === 0, "the comment to go");
    expect(marked(page)).toBe("");
    expect(existsSync(commentsPath(page.home, page.path))).toBe(false);
  });

  test("clicking commented text brings its comment forward; clicking its quote goes to the text", async () => {
    const page = await openPage(REPORT);
    const { document } = page;
    select(page, "#report p", "two parts");
    await addComment(page, "One");
    select(page, "#report td", "Screens");
    await addComment(page, "Two");
    (document.querySelectorAll("mark.comment-mark")[1] as unknown as HTMLElement).click();
    expect(document.querySelector(".comment-card.is-active .comment-body")?.textContent).toBe("Two");
    (document.querySelector(".comment-card .comment-quote") as unknown as HTMLElement).click();
    expect(document.querySelector(".comment-card.is-active .comment-body")?.textContent).toBe("One");
    expect(document.querySelector("mark.comment-mark.is-active")?.textContent).toBe("two parts");
  });

  test("a comment in the closed details of a row opens the row when its quote is clicked", async () => {
    const page = await openPage(REPORT);
    const { document } = page;
    select(page, "#report .ledger-body li", "Adapter");
    await addComment(page, "Why?");
    // happy-dom has no layout: the row's details are made to measure as clipped
    const text = document.querySelector(".ledger-row .ledger-text") as unknown as HTMLElement;
    Object.defineProperty(text, "scrollHeight", { value: 100 });
    Object.defineProperty(text, "clientHeight", { value: 40 });
    (document.querySelector(".ledger-row") as unknown as HTMLElement).classList.add("has-more");
    const mark = document.querySelector("mark.comment-mark") as unknown as HTMLElement;
    // The mark sits in the hidden part of the closed row
    mark.getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON() {} }) as DOMRect;
    (document.querySelector(".comment-card .comment-quote") as unknown as HTMLElement).click();
    expect(document.querySelector(".ledger-row")?.classList.contains("is-open")).toBe(true);
  });
});

describe("the report is rewritten", () => {
  test("comments follow; one whose text is gone is listed under the title and counted in the bar", async () => {
    const page = await openPage(REPORT);
    const { document } = page;
    select(page, "#report h2", "51 days");
    await addComment(page, "Too much");
    select(page, "#report .ledger-body li", "Adapter 0.5");
    await addComment(page, "Drop it");
    writeFileSync(page.path, REPORT.replace("— 51 days", "— 49 days").replace("  - Adapter 0.5\n", ""));
    await until(() => document.getElementById("lost-comments") !== null, "the lost comments");
    expect(document.querySelector(".lost-comments .comment-body")?.textContent).toBe("Drop it");
    // Under the title
    expect(document.querySelector("#report h1")?.nextElementSibling?.id).toBe("lost-comments");
    expect(document.getElementById("lost-jump")?.textContent).toBe("1 comment lost their place — show");
    expect((document.getElementById("lost-jump") as unknown as { hidden: boolean }).hidden).toBe(false);
    expect(cards(page)).toEqual(["Too much"]);
    expect(document.querySelector("#comment-cards .comment-original")?.textContent).toBe("Was: 51 days");
    expect(marked(page)).toContain("49 days");
  });

  test("a lost comment is attached to the current selection", async () => {
    const page = await openPage(REPORT);
    const { document } = page;
    select(page, "#report .ledger-body li", "Adapter 0.5");
    await addComment(page, "Drop it");
    writeFileSync(page.path, REPORT.replace("  - Adapter 0.5\n", ""));
    await until(() => document.getElementById("lost-comments") !== null, "the lost comments");
    select(page, "#report .ledger-body li", "Setup 0.5");
    const attach = [...document.querySelectorAll(".lost-comments .text-button")].find((b) => b.textContent === "Attach to selection") as unknown as HTMLElement;
    attach.click();
    await until(() => document.getElementById("lost-comments") === null, "the comment to be attached");
    expect(marked(page)).toBe("Setup 0.5");
  });

  describe("deleting the lost comments at once", () => {
    const GONE = REPORT.replace("  - Adapter 0.5\n", "").replace("  > Assumes the existing form\n", "");
    const button = (page: Page, text: string) => [...page.document.querySelectorAll("#lost-comments button")].find((b) => b.textContent === text) as unknown as HTMLElement | undefined;
    const stored = (page: Page) => (JSON.parse(readFileSync(commentsPath(page.home, page.path), "utf8")) as { comments: { body: string }[] }).comments.map((c) => c.body);

    async function twoLostOneKept() {
      const page = await openPage(REPORT);
      select(page, "#report .ledger-body li", "Adapter 0.5");
      await addComment(page, "Lost 1");
      select(page, "#report .ledger-body blockquote", "existing form");
      await addComment(page, "Lost 2");
      select(page, "#report p", "two parts");
      await addComment(page, "Kept");
      expect(button(page, "Delete all")).toBeUndefined();
      writeFileSync(page.path, GONE);
      await until(() => page.document.querySelectorAll(".lost-comments .comment-card").length === 2, "the lost comments");
      return page;
    }

    test("Delete all, then Delete: only the attached comment is left, and the box and its notices go", async () => {
      const page = await twoLostOneKept();
      const { document } = page;
      button(page, "Delete all")!.click();
      expect(document.querySelector(".lost-confirm p")?.textContent).toBe("Delete the 2 comments that lost their place? This cannot be undone.");
      expect(document.activeElement?.textContent).toBe("Cancel");
      button(page, "Delete")!.click();
      await until(() => document.getElementById("lost-comments") === null, "the lost comments to go");
      expect(stored(page)).toEqual(["Kept"]);
      expect(cards(page)).toEqual(["Kept"]);
      expect((document.getElementById("lost-jump") as unknown as { hidden: boolean }).hidden).toBe(true);
      expect((document.getElementById("comments-lost") as unknown as { hidden: boolean }).hidden).toBe(true);
    });

    test("Cancel and Esc delete nothing", async () => {
      const page = await twoLostOneKept();
      const { document, window } = page;
      button(page, "Delete all")!.click();
      button(page, "Cancel")!.click();
      expect(document.querySelector(".lost-confirm")).toBeNull();
      expect(document.activeElement?.id).toBe("lost-delete-all");
      button(page, "Delete all")!.click();
      document.activeElement!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.querySelector(".lost-confirm")).toBeNull();
      expect(stored(page)).toEqual(["Lost 1", "Lost 2", "Kept"]);
      expect(document.querySelectorAll(".lost-comments .comment-card")).toHaveLength(2);
    });

    test("when every comment was lost, the file goes", async () => {
      const page = await openPage(REPORT);
      select(page, "#report .ledger-body li", "Adapter 0.5");
      await addComment(page, "Lost");
      writeFileSync(page.path, GONE);
      await until(() => page.document.getElementById("lost-comments") !== null, "the lost comment");
      button(page, "Delete all")!.click();
      expect(page.document.querySelector(".lost-confirm p")?.textContent).toBe("Delete the comment that lost its place? This cannot be undone.");
      button(page, "Delete")!.click();
      await until(() => page.document.getElementById("lost-comments") === null, "the lost comment to go");
      expect(existsSync(commentsPath(page.home, page.path))).toBe(false);
    });

    test("only those shown in the question: one attached again in another window stays", async () => {
      const page = await twoLostOneKept();
      const { document } = page;
      button(page, "Delete all")!.click();
      // Another window on the same report attaches "Lost 1" again
      const other = createReportWindow({ target: null, home: page.home });
      const shown = other.open(page.path);
      const lost1 = shown.comments.find((c) => c.body === "Lost 1")!;
      const at = shown.text.indexOf("Setup 0.5");
      expect(other.comment({ op: "reattach", id: lost1.id, selection: { start: at, end: at + 9, quote: "Setup 0.5", prefix: "", suffix: "" }, shown: shown.stamp }).ok).toBe(true);
      button(page, "Delete")!.click();
      await until(() => document.getElementById("lost-comments") === null, "the lost comments to go");
      expect(stored(page)).toEqual(["Lost 1", "Kept"]);
    });
  });

  test("the comment marks and the change marks both show on the same text", async () => {
    const page = await openPage(REPORT);
    const { document } = page;
    select(page, "#report p", "two parts");
    await addComment(page, "Which?");
    writeFileSync(page.path, REPORT.replace("about two months", "about ten weeks"));
    await until(() => document.querySelector(".is-changed") !== null, "the change marks");
    const changed = document.querySelector(".is-changed");
    expect(changed?.querySelector("mark.comment-mark")?.textContent).toBe("two parts");
  });

  test("a changed detail of a breakdown row marks the row", async () => {
    const md = "## Breakdown\n\n- A. Camera — 4.5 days\n  - Screen 1.5\n  - Tests 1\n- B. Brand kit — 9 days\n  - Logo 3\n";
    const page = await openPage(md);
    writeFileSync(page.path, md.replace("Tests 1", "Tests and devices 1"));
    await until(() => page.document.querySelector(".is-changed") !== null, "the change marks");
    const changed = [...page.document.querySelectorAll(".is-changed")];
    expect(changed.length).toBe(1);
    expect(changed[0].classList.contains("ledger-row")).toBe(true);
  });

  test("the button in the bar clears the change marks, not the comments", async () => {
    const page = await openPage(REPORT);
    const { document } = page;
    select(page, "#report p", "two parts");
    await addComment(page, "Keep me");
    writeFileSync(page.path, REPORT.replace("51 days", "50 days"));
    await until(() => document.querySelector(".is-changed") !== null, "the change marks");
    const reset = document.getElementById("reset") as unknown as HTMLButtonElement;
    expect(reset.textContent).toBe("Clear the change marks");
    reset.click();
    await until(() => document.querySelectorAll(".is-changed").length === 0, "the marks to go");
    expect((document.getElementById("marks-row") as unknown as { hidden: boolean }).hidden).toBe(true);
    expect(cards(page)).toEqual(["Keep me"]);
    expect(document.getElementById("status")?.textContent).toBe("Cleared the change marks");
  });
});

describe("the change marks stay until the user clears them", () => {
  // Each rewrite gets a new mtime, as the AI's writes would
  let mtime = Date.parse("2026-12-03T03:00:00Z") / 1000;
  const rewrite = (path: string, text: string) => {
    writeFileSync(path, text);
    mtime += 60;
    utimesSync(path, mtime, mtime);
  };
  const marks = (page: Page) =>
    [...page.document.querySelectorAll("#report .is-changed")].map((el) => `${el.getAttribute("data-v")}:${el.getAttribute("data-c")}`);
  const legend = (page: Page) => [...page.document.querySelectorAll("#marks-legend .legend-chip")].map((el) => el.textContent);

  const A = "# R\n\nAlpha.\n\nBeta.\n\nGamma.\n";
  const B = "# R\n\nAlpha.\n\nBeta changed.\n\nGamma.\n";
  const C = "# R\n\nAlpha changed.\n\nBeta changed.\n\nGamma.\n";

  test("A → B → C: version 1 and version 2 in their own colours, with a legend; the same after opening again", async () => {
    const page = await openPage(A);
    rewrite(page.path, B);
    await until(() => marks(page).length === 1, "version 1");
    rewrite(page.path, C);
    await until(() => marks(page).length === 2, "version 2");
    expect(marks(page)).toEqual(["2:1", "1:0"]);
    // The swatch's number, then the version, the file's mtime of that version and how many of its marks are left
    const time = (s: number) => new Date(s * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
    expect(legend(page)).toEqual([`1Version 1  ${time(mtime - 60)} · 1 change`, `2Version 2  ${time(mtime)} · 1 change`]);
    expect(page.document.getElementById("changes-jump")?.textContent).toBe("2 changes — show");
    const again = await openPage(C, { same: { path: page.path, home: page.home } });
    expect(marks(again)).toEqual(["2:1", "1:0"]);
  });

  test("clearing in one window clears the other; the next rewrite is version 1", async () => {
    const page = await openPage(A);
    rewrite(page.path, B);
    await until(() => marks(page).length === 1, "version 1");
    const other = await openPage(B, { same: { path: page.path, home: page.home } });
    expect(marks(other)).toEqual(["1:0"]);
    (other.document.getElementById("reset") as unknown as HTMLButtonElement).click();
    await until(() => marks(page).length === 0, "the other window's marks to go");
    rewrite(page.path, C);
    await until(() => marks(page).length === 1, "the next rewrite");
    expect(marks(page)).toEqual(["1:0"]);
  });

  test("going to a mark from the bar says which one it is", async () => {
    const page = await openPage(A);
    rewrite(page.path, C);
    await until(() => marks(page).length === 2, "two marks");
    const jump = page.document.getElementById("changes-jump") as unknown as HTMLButtonElement;
    jump.click();
    const at = () => page.document.getElementById("marks-at") as unknown as { hidden: boolean; textContent: string; previousElementSibling: Element | null };
    expect(at().textContent).toBe("1 of 2");
    expect(at().previousElementSibling?.id).toBe("marks-legend");
    jump.click();
    expect(at().textContent).toBe("2 of 2");
    expect(page.document.querySelector("#report .is-current")?.textContent).toBe("Beta changed.");
    // A version's entry starts from its first mark
    const chip = page.document.querySelector("#marks-legend .legend-chip") as unknown as HTMLButtonElement;
    chip.click();
    expect(at().textContent).toBe("1 of 2 in version 1");
    expect(at().previousElementSibling?.id).toBe("marks-legend");
    expect(chip.classList.contains("is-current")).toBe(true);
    expect(page.document.getElementById("changes-jump")?.classList.contains("is-current")).toBe(false);
  });

  test("a table keeps the room for Read after its last mark is read, so its numbers do not move", async () => {
    const T = "# R\n\n| Item | Days |\n| --- | --- |\n| Build | 30 |\n| Total | 38 |\n";
    const page = await openPage(T);
    rewrite(page.path, T.replace("38", "41"));
    await until(() => marks(page).length === 1, "the row's mark");
    const table = page.document.querySelector("#report table") as unknown as HTMLElement;
    expect(table.classList.contains("keeps-mark-room")).toBe(true);
    (page.document.querySelector("#report .is-changed .mark-read") as unknown as HTMLButtonElement).click();
    await until(() => marks(page).length === 0, "the mark to go");
    expect(table.classList.contains("keeps-mark-room")).toBe(true);
  });

  test("Undo after Read brings the mark back, in its version", async () => {
    const page = await openPage(A);
    rewrite(page.path, B);
    await until(() => marks(page).length === 1, "version 1");
    rewrite(page.path, C);
    await until(() => marks(page).length === 2, "version 2");
    const unread = () => page.document.querySelector("#report .mark-unread") as unknown as HTMLButtonElement | null;
    expect(unread()).toBeNull();
    const first = page.document.querySelector("#report .is-changed") as unknown as HTMLElement;
    (first.querySelector(".mark-read") as unknown as HTMLButtonElement).click();
    await until(() => marks(page).length === 1, "the read mark to go");
    // "Undo" stands where "Read" was, and adds no text to the block
    expect(unread()?.closest("[data-b]")).toBe(first);
    expect(unread()?.getAttribute("aria-label")).toBe("Undo");
    expect(first.textContent).toBe("Alpha changed.");
    unread()!.click();
    await until(() => marks(page).length === 2, "the mark to come back");
    expect(marks(page)).toEqual(["2:1", "1:0"]);
    expect(unread()).toBeNull();
    // Back for good: another window sees it too
    const other = await openPage(C, { same: { path: page.path, home: page.home } });
    expect(marks(other)).toEqual(["2:1", "1:0"]);
  });

  test("Read clears that mark only, in every window on the report, and adds no text to the block", async () => {
    const page = await openPage(A);
    rewrite(page.path, C);
    await until(() => marks(page).length === 2, "two marks");
    const other = await openPage(C, { same: { path: page.path, home: page.home } });
    const first = page.document.querySelector("#report .is-changed") as unknown as HTMLElement;
    expect(first.textContent).toBe("Alpha changed.");
    (first.querySelector(".mark-read") as unknown as HTMLButtonElement).click();
    await until(() => marks(page).length === 1, "the read mark to go");
    expect(page.document.querySelector("#report .is-changed")?.textContent).toBe("Beta changed.");
    await until(() => marks(other).length === 1, "the other window to follow");
  });

  // docs/design.md "印に前の文を出す"
  const prevText = (page: Page) => page.document.querySelector(".prev-text") as unknown as HTMLElement & { hidden: boolean };
  const flagOf = (page: Page, text: string) =>
    [...page.document.querySelectorAll("#report .is-changed")].find((el) => el.textContent === text)?.querySelector(".mark-flag") as unknown as HTMLButtonElement;
  // "<version> | <earlier text>", what is gone as [-…-] and what was added as {+…+}
  const diffText = (node: { childNodes: ArrayLike<unknown> }): string =>
    [...(node.childNodes as unknown as { nodeName: string; textContent: string; childNodes: ArrayLike<unknown> }[])]
      .map((n) => (n.nodeName === "DEL" ? `[-${n.textContent}-]` : n.nodeName === "INS" ? `{+${n.textContent}+}` : n.nodeName === "#text" ? n.textContent : diffText(n)))
      .join("");
  const bubble = (page: Page) =>
    `${prevText(page).querySelector(".prev-text-version")?.textContent} | ${diffText(prevText(page).querySelector(".prev-text-scroll")!)}`;

  test("pressing a mark's number shows the earlier text, and a block added says so; pressing again closes it", async () => {
    const page = await openPage(A);
    rewrite(page.path, B.replace("Gamma.", "Gamma.\n\nDelta."));
    await until(() => marks(page).length === 2, "two marks");
    flagOf(page, "Beta changed.").click();
    expect(prevText(page).hidden).toBe(false);
    expect(bubble(page)).toBe("Version 1 | Beta{+ changed+}.");
    expect(flagOf(page, "Beta changed.").getAttribute("aria-expanded")).toBe("true");
    flagOf(page, "Delta.").click();
    expect(bubble(page)).toBe("Version 1 | (newly added)");
    flagOf(page, "Delta.").click();
    expect(prevText(page).hidden).toBe(true);
    // Outside the report, so not in its text, and a marked block's text is only its own
    expect(page.document.querySelector("#report .prev-text")).toBeNull();
    expect(page.document.querySelector("#report .is-changed")?.textContent).toBe("Beta changed.");
  });

  test("the earlier text of a table row is a row under the table's column heads, the changed cell marked; a new rewrite closes the bubble", async () => {
    const T = "# R\n\n| Item | Days | Note |\n| --- | --- | --- |\n| Build | 30 | |\n";
    const page = await openPage(T);
    rewrite(page.path, T.replace("30", "34"));
    await until(() => marks(page).length === 1, "the row's mark");
    const flag = page.document.querySelector("#report tr.is-changed td:first-child .mark-flag") as unknown as HTMLButtonElement;
    flag.click();
    const cells = (selector: string) => [...prevText(page).querySelectorAll(selector)].map((el) => el.textContent);
    expect(cells(".prev-text-row th")).toEqual(["Item", "Days", "Note"]);
    expect(cells(".prev-text-row td")).toEqual(["Build", "3034", ""]);
    expect(cells(".prev-text-row .prev-gone")).toEqual(["30"]);
    expect(cells(".prev-text-row .prev-added")).toEqual(["34"]);
    rewrite(page.path, T.replace("30", "35"));
    await until(() => prevText(page).hidden, "the bubble to close");
  });

  test("what is gone and what was added are marked, with a key, unless most of it changed; the close button closes it", async () => {
    const P = "# R\n\n## Result\n\nThe list loads 60 photos at a time and more when you scroll to the end.\n\nShort one.\n";
    const page = await openPage(P);
    rewrite(page.path, P.replace("60 photos", "100 photos").replace("Short one.", "Entirely different words here.").replace("## Result", "## Result and plan"));
    await until(() => marks(page).length === 3, "three marks");
    flagOf(page, "The list loads 100 photos at a time and more when you scroll to the end.").click();
    expect(bubble(page)).toBe("Version 1 | The list loads [-60-]{+100+} photos at a time and more when you scroll to the end.");
    expect(prevText(page).querySelector(".prev-text-key")?.textContent).toBe("goneadded");
    expect(prevText(page).querySelector(".prev-text-head")?.textContent).toBe("Version 1Changes from the earlier text:goneadded");
    // Only added: no "gone" in the key
    flagOf(page, "Result and plan").click();
    expect(bubble(page)).toBe("Version 1 | Result{+ and plan+}");
    expect(prevText(page).querySelector(".prev-text-key")?.textContent).toBe("added");
    flagOf(page, "Entirely different words here.").click();
    expect(bubble(page)).toBe("Version 1 | Short one.");
    expect(prevText(page).querySelector(".prev-text-key")).toBeNull();
    expect(prevText(page).querySelector(".prev-text-head")?.textContent).toBe("Version 1Earlier text:");
    (prevText(page).querySelector(".prev-text-close") as unknown as HTMLButtonElement).click();
    expect(prevText(page).hidden).toBe(true);
  });

  test("an open bubble stays when another window reads a different mark", async () => {
    const page = await openPage(A);
    rewrite(page.path, C);
    await until(() => marks(page).length === 2, "two marks");
    flagOf(page, "Beta changed.").click();
    const other = await openPage(C, { same: { path: page.path, home: page.home } });
    const alpha = [...other.document.querySelectorAll("#report .is-changed")].find((el) => el.textContent === "Alpha changed.");
    (alpha?.querySelector(".mark-read") as unknown as HTMLButtonElement).click();
    await until(() => marks(page).length === 1, "the other window's read to arrive");
    expect(prevText(page).hidden).toBe(false);
    expect(bubble(page)).toBe("Version 1 | Beta{+ changed+}.");
  });

  test("the pointer resting on a marked block opens the earlier text; leaving it closes it; Escape closes a pinned one", async () => {
    const page = await openPage(A);
    rewrite(page.path, B);
    await until(() => marks(page).length === 1, "version 1");
    const block = page.document.querySelector("#report .is-changed")!;
    const Mouse = page.window.MouseEvent;
    block.dispatchEvent(new Mouse("mouseover", { bubbles: true }));
    await until(() => !prevText(page).hidden, "the bubble to open");
    expect(bubble(page)).toBe("Version 1 | Beta{+ changed+}.");
    block.dispatchEvent(new Mouse("mouseout", { bubbles: true, relatedTarget: page.document.body }));
    await until(() => prevText(page).hidden, "the bubble to close");
    flagOf(page, "Beta changed.").click();
    page.document.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(prevText(page).hidden).toBe(true);
  });

  test("the version tags are not part of the report's text: a comment on a marked block keeps its quote", async () => {
    const page = await openPage(A);
    rewrite(page.path, B);
    await until(() => marks(page).length === 1, "version 1");
    select(page, "#report p", "Beta changed");
    await addComment(page, "Why?");
    expect(marked(page)).toBe("Beta changed");
  });
});

describe("sending to the AI", () => {
  const sent = (page: Page) => {
    const dir = join(`/tmp/reportboard-${process.getuid?.() ?? 0}`, "outbox", page.target as string);
    return existsSync(dir) ? (require("node:fs").readdirSync(dir) as string[]).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8"))) : [];
  };

  async function send(page: Page, note: string) {
    const { document, window } = page;
    (document.getElementById("send-open") as unknown as HTMLElement).click();
    const box = document.getElementById("send-note") as HTMLTextAreaElement;
    box.value = note;
    box.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  }

  test("every comment goes with the note; the comments get the send mark; the report does not change", async () => {
    const page = await openPage(REPORT);
    const { document } = page;
    select(page, "#report td", "4.5");
    await addComment(page, "Less?");
    select(page, "#report .ledger-name", "Camera check");
    await addComment(page, "Split it");
    await send(page, "Fix what I commented on");
    await until(() => sent(page).length === 1, "the send");
    const [message] = sent(page);
    expect(message.instruction).toBe("Fix what I commented on");
    expect(message.file).toBe(page.path);
    expect(message.comments).toEqual([
      { id: expect.any(String), section: { level: 2, heading: "Breakdown — 51 days", row: "A. Camera check" }, line: 7, endLine: 7, quote: "Camera check", comment: "Split it", sentBefore: false },
      { id: expect.any(String), section: { level: 2, heading: "Breakdown — 51 days" }, line: 16, endLine: 16, quote: "4.5", comment: "Less?", sentBefore: false },
    ]);
    await until(() => document.querySelectorAll(".comment-sent.is-sent").length === 2, "the send marks");
    expect((document.getElementById("send-panel") as unknown as { hidden: boolean }).hidden).toBe(true);
    // Nobody is receiving: the window says the send is kept and how to get it to the AI
    expect((document.getElementById("delivery-notice") as unknown as { hidden: boolean }).hidden).toBe(false);
    expect(readFileSync(page.path, "utf8")).toBe(REPORT);
  });

  test("a comment being written is saved first and sent with the others", async () => {
    const page = await openPage(REPORT);
    const { document, window } = page;
    select(page, "#report p", "two parts");
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "µ", code: "KeyM", metaKey: true, altKey: true, bubbles: true }));
    const box = document.querySelector('.comment-card[data-key="draft"] textarea') as HTMLTextAreaElement;
    box.value = "Not saved yet";
    box.dispatchEvent(new window.Event("input", { bubbles: true }));
    await send(page, "");
    await until(() => sent(page).length === 1, "the send");
    expect(sent(page)[0].comments.map((c: { comment: string }) => c.comment)).toEqual(["Not saved yet"]);
  });

  test("lines are those of the Markdown on disk, also when the window has not reloaded it yet", async () => {
    const page = await openPage(REPORT);
    select(page, "#report td", "Screens");
    await addComment(page, "x");
    const before = sent(page).length;
    // The AI adds two lines at the top; the send comes before the next poll
    writeFileSync(page.path, REPORT.replace("# Estimate\n", "# Estimate\n\nA new line.\n"));
    const result = page.api.send({ instruction: "" }) as { ok: boolean };
    expect(result.ok).toBe(true);
    expect(sent(page).length).toBe(before + 1);
    expect(sent(page).at(-1).comments[0].line).toBe(18);
  });

  // What each card says about sending, by its comment
  const sendMarks = (page: Page) =>
    Object.fromEntries([...page.document.querySelectorAll("#comment-cards .comment-card")].map((c) => [c.querySelector(".comment-body")?.textContent, c.querySelector(".comment-sent")?.textContent?.includes("(the latest send)") ? "latest" : c.querySelector(".comment-sent.is-sent") ? "sent" : "not sent"]));

  async function sendAndWait(page: Page) {
    const before = sent(page).length;
    // Two sends never share a time
    await Bun.sleep(5);
    await send(page, "");
    await until(() => sent(page).length === before + 1 && page.document.getElementById("send-panel")?.hasAttribute("hidden") === true, "the send");
  }

  test("two comments added after a send: both are marked as the latest send", async () => {
    const page = await openPage(REPORT);
    select(page, "#report td", "Screens");
    await addComment(page, "First");
    await sendAndWait(page);
    expect(sendMarks(page)).toEqual({ First: "sent" });
    select(page, "#report p", "two parts");
    await addComment(page, "Second");
    select(page, "#report .ledger-name", "Camera check");
    await addComment(page, "Third");
    await sendAndWait(page);
    expect(sendMarks(page)).toEqual({ First: "sent", Second: "latest", Third: "latest" });
    expect(sent(page).find((m: { comments: unknown[] }) => m.comments.length === 3).comments.map((c: { comment: string; sentBefore: boolean }) => [c.comment, c.sentBefore])).toEqual([["Second", false], ["Third", false], ["First", true]]);
  });

  test("the line after a send counts the new comments apart from those sent before", async () => {
    const page = await openPage(REPORT);
    const notice = () => page.document.getElementById("delivery-notice")?.textContent ?? "";
    select(page, "#report td", "Screens");
    await addComment(page, "First");
    await sendAndWait(page);
    expect(notice()).toStartWith("Sent 1 comment to the AI.");
    select(page, "#report p", "two parts");
    await addComment(page, "Second");
    await sendAndWait(page);
    expect(notice()).toStartWith("Sent 1 new comment (2 with the 1 sent before) to the AI.");
    await sendAndWait(page);
    expect(notice()).toStartWith("Sent again the 2 comments sent before to the AI.");
  });

  test("a comment changed after a send is the latest one when sent again", async () => {
    const page = await openPage(REPORT);
    select(page, "#report td", "Screens");
    await addComment(page, "First");
    select(page, "#report p", "two parts");
    await addComment(page, "Second");
    await sendAndWait(page);
    expect(sendMarks(page)).toEqual({ First: "sent", Second: "sent" });
    const id = (page.document.querySelector("#comment-cards .comment-card:last-child") as unknown as HTMLElement).dataset.id as string;
    expect(page.api.comment({ op: "edit", id, body: "First, changed" })).toMatchObject({ ok: true });
    await until(() => cards(page).includes("First, changed"), "the change to show");
    expect(sendMarks(page)).toEqual({ "First, changed": "not sent", Second: "sent" });
    await sendAndWait(page);
    expect(sendMarks(page)).toEqual({ "First, changed": "latest", Second: "sent" });
  });

  test("a comment added in another window before the send is the latest one", async () => {
    const page = await openPage(REPORT);
    select(page, "#report td", "Screens");
    await addComment(page, "First");
    await sendAndWait(page);
    // The same report in a window with another name
    const other = createReportWindow({ target: `${page.target}-other`, home: page.home });
    const shown = other.open(page.path) as { text: string; stamp: { mtimeMs: number; size: number } };
    const start = shown.text.indexOf("two parts");
    const selection = { start, end: start + 9, quote: "two parts", prefix: shown.text.slice(Math.max(0, start - 32), start), suffix: shown.text.slice(start + 9, start + 41) };
    expect(other.comment({ op: "add", selection, body: "From the other window", shown: shown.stamp })).toMatchObject({ ok: true });
    await sendAndWait(page);
    expect(sendMarks(page)).toEqual({ First: "sent", "From the other window": "latest" });
  });

  test("nothing to send: no comment and no note", async () => {
    const page = await openPage(REPORT);
    await send(page, "");
    await until(() => (page.document.getElementById("send-error")?.textContent ?? "") !== "", "the reason");
    expect(page.document.getElementById("send-error")?.textContent).toBe("There is nothing to send: no comments and no note");
    expect(sent(page)).toEqual([]);
  });

  test("an unnamed window keeps comments but cannot send", async () => {
    const page = await openPage(REPORT, { target: null });
    select(page, "#report p", "two parts");
    await addComment(page, "Kept");
    expect(cards(page)).toEqual(["Kept"]);
    expect(page.document.getElementById("comments-hint")?.textContent).toContain("not connected to the AI");
    // The button opens the form, which says why and cannot send
    (page.document.getElementById("send-open") as unknown as HTMLElement).click();
    expect((page.document.getElementById("send-panel") as unknown as { hidden: boolean }).hidden).toBe(false);
    expect(page.document.getElementById("send-summary")?.textContent).toContain("not connected to the AI");
    expect((page.document.getElementById("send-do") as unknown as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("what the user wrote is not lost", () => {
  test("saving fails: the text stays in the box with the reason", async () => {
    const page = await openPage(REPORT);
    const { document, window } = page;
    // The comments cannot be written
    rmSync(page.home, { recursive: true, force: true });
    writeFileSync(page.home, "not a directory");
    select(page, "#report p", "two parts");
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "µ", code: "KeyM", metaKey: true, altKey: true, bubbles: true }));
    const box = document.querySelector('.comment-card[data-key="draft"] textarea') as HTMLTextAreaElement;
    box.value = "Do not lose me";
    box.dispatchEvent(new window.Event("input", { bubbles: true }));
    box.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => (document.querySelector('.comment-card[data-key="draft"] .form-error')?.textContent ?? "") !== "", "the error");
    expect((document.querySelector('.comment-card[data-key="draft"] textarea') as HTMLTextAreaElement).value).toBe("Do not lose me");
    expect(document.querySelector('.comment-card[data-key="draft"] .form-error')?.textContent).toStartWith("Could not save");
    rmSync(page.home, { force: true });
  });

  test("an unreadable comments file is not written over and the window says where it is", async () => {
    const page = await openPage(REPORT);
    const { document } = page;
    select(page, "#report p", "two parts");
    await addComment(page, "First");
    writeFileSync(commentsPath(page.home, page.path), "{ broken");
    await until(() => !(document.getElementById("comments-error") as unknown as { hidden: boolean }).hidden, "the notice");
    expect(document.getElementById("comments-error")?.textContent).toContain(commentsPath(page.home, page.path));
    expect(page.api.comment({ op: "delete", id: "x" })).toMatchObject({ ok: false, error: "unreadable" });
    expect(readFileSync(commentsPath(page.home, page.path), "utf8")).toBe("{ broken");
  });
});
