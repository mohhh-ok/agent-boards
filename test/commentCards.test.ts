import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Window } from "happy-dom";
import { pageOwnCode } from "../scripts/inline-scripts.ts";
// commentCards.js is CommonJS shared with the windows (<script>)
const commentCards = require("../lib/commentCards.js");

const card = (height: number) => ({ offsetHeight: height, style: { top: "" } });

describe("stackCards", () => {
  test("cards sit level with their text unless the card before is in the way", () => {
    const a = card(50);
    const b = card(30);
    const c = card(20);
    const bottom = commentCards.stackCards([
      { card: a, want: 10 },
      { card: b, want: 40 },
      { card: c, want: 200 },
    ]);
    expect([a.style.top, b.style.top, c.style.top]).toEqual(["10px", "68px", "200px"]);
    expect(bottom).toBe(228);
  });

  test("no cards", () => {
    expect(commentCards.stackCards([])).toBe(0);
  });
});

describe("wireCommentInput", () => {
  function setup(value: string) {
    const window = new Window();
    const document = window.document;
    const input = document.createElement("textarea");
    const ok = document.createElement("button");
    const cancel = document.createElement("button");
    document.body.append(input, ok, cancel);
    input.value = value;
    const saved: string[] = [];
    let cancelled = 0;
    commentCards.wireCommentInput({ input, ok, cancel, onSave: (text: string) => saved.push(text), onCancel: () => (cancelled += 1) });
    const key = (init: Record<string, unknown>) => input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", keyCode: 13, cancelable: true, ...init }));
    return { input, ok, cancel, saved, cancelled: () => cancelled, key };
  }

  test("Enter and OK save the trimmed text", () => {
    const s = setup("  looks wrong \n");
    s.key({});
    s.ok.click();
    expect(s.saved).toEqual(["looks wrong", "looks wrong"]);
  });

  test("blank text is not saved", () => {
    const s = setup("  \n ");
    s.key({});
    s.ok.click();
    expect(s.saved).toEqual([]);
  });

  test("Shift+Enter does not save", () => {
    const s = setup("x");
    s.key({ shiftKey: true });
    expect(s.saved).toEqual([]);
  });

  test("Esc and the cancel button give up", () => {
    const s = setup("x");
    s.key({ key: "Escape", keyCode: 27 });
    s.cancel.click();
    expect(s.cancelled()).toBe(2);
    expect(s.saved).toEqual([]);
  });
});

describe("the windows use the shared cards", () => {
  for (const page of ["reportboard.html", "textboard.html"]) {
    test(`${page} loads commentCards.js after enterKey.js and stacks no cards of its own`, () => {
      const html = readFileSync(resolve(import.meta.dir, "..", page), "utf8");
      expect(html).toContain('<script src="enterKey.js"></script>\n<script src="lib/commentCards.js"></script>');
      expect(pageOwnCode(page)).not.toMatch(/offsetHeight \+ 8/);
    });
  }
});
