import { describe, expect, test } from "bun:test";
import { emphasizeQuantities, renderReport } from "../lib/report.ts";

// The attributes for comments (data-src and the like; test/reportText.test.ts) are left out, so these read as the layout
const render = (md: string) => {
  const r = renderReport(md, { baseDir: "/base/dir" });
  return { ...r, html: r.html.replace(/ data-(?:src|o|row|col)="[^"]*"/g, "") };
};

describe("renderReport", () => {
  test("the first h1 is the title and h2s make the contents", () => {
    const r = render("# Report\n\n## One\n\ntext\n\n## Two `x`\n");
    expect(r.title).toBe("Report");
    expect(r.headings).toEqual([
      { id: "section-1", text: "One" },
      { id: "section-2", text: "Two x" },
    ]);
    expect(r.html).toContain('<h2 id="section-2" class="section-heading">Two <code>x</code></h2>');
  });

  test("a list of '<name> — <number> <unit>' items becomes a ledger with bars against the largest value", () => {
    const r = render("- A. Camera — 4.5 人日 (revised)。Setup 0.5, tests 1\n- B. Selfie — 9 人日。Recording 1.5\n- C. Short — 2 人日\n");
    expect(r.html).toContain('<ol class="ledger" data-max="9" data-unit="人日">');
    expect(r.html).toContain('<span class="ledger-num">4.5</span> <span class="ledger-unit">人日</span>');
    expect(r.html).toContain('style="width:50.0%"');
    expect(r.html).toContain('style="width:100.0%"');
    expect(r.html).toContain('<div class="ledger-name">A. Camera</div><div class="ledger-body"><span class="ledger-lead">(revised)。Setup 0.5, tests 1</span></div>');
    expect(r.html).toContain('<div class="ledger-name">B. Selfie</div><div class="ledger-body"><span class="ledger-lead">Recording 1.5</span></div>');
    expect(r.html).toContain('<li id="row-3" class="ledger-row is-short">');
  });

  test("h2, h3 and ledger rows get ids in one sequence", () => {
    const r = render("# T\n\n- X — 1 人日\n- Y — 2 人日\n\n## 内訳\n\n- A. `cam` — 1 人日\n- A. `cam` — 2 人日\n\n## 内訳\n\n- A. `cam` — 3 人日\n- B — 4 人日\n");
    expect(r.headings.map((h) => h.id)).toEqual(["section-3", "section-6"]);
    expect(r.html).toContain('<li id="row-4" class="ledger-row is-short">');
  });

  test("a nested list and notes under a ledger item are its details; the nested list stays a plain list", () => {
    const r = render("- A. Camera — 4.5 人日\n  - Setup — 1 人日\n  - Tests — 2 人日\n\n  > Assumes the form\n- B. Selfie — 9 人日。Lead\n  - Recording 1.5\n");
    expect(r.html).toContain('<ol class="ledger" data-max="9" data-unit="人日">');
    expect(r.html).toContain('<div class="ledger-name">A. Camera</div><div class="ledger-body"><ul>\n<li>Setup — <span class="qty">1 人日</span></li>');
    expect(r.html).toContain('<blockquote class="note"><p>Assumes the form</p>');
    expect(r.html).toContain('<div class="ledger-body"><p><span class="ledger-lead">Lead</span></p><ul>\n<li>Recording 1.5</li>');
    expect(r.html.match(/class="ledger"/g)?.length).toBe(1);
  });

  test("a list stays a list when an item does not fit or units differ", () => {
    expect(render("- A — 1 人日\n- B is plain\n").html).not.toContain("ledger");
    expect(render("- A — 1 人日\n- B — 2 時間\n").html).not.toContain("ledger");
    expect(render("- A — 1 人日\n").html).not.toContain("ledger");
  });

  test("numeric table columns are right-aligned with bars; text columns are not", () => {
    const r = render("| model | time | note |\n| --- | --- | --- |\n| a | 100 秒 | ok |\n| b | 50 秒 | 2 |\n");
    expect(r.html).toContain('<th class="num">time</th>');
    expect(r.html).toContain('<td class="num"><span class="num-value">50 秒</span><span class="bar" aria-hidden="true"><span style="width:50.0%"></span></span></td>');
    expect(r.html).toContain("<td>ok</td>");
  });

  test("quantities in text are emphasized, but not inside code", () => {
    const r = render("Total 50.5 人日 and 30% done. `12 件`\n");
    expect(r.html).toContain('<span class="qty">50.5 人日</span>');
    expect(r.html).toContain('<span class="qty">30%</span>');
    expect(r.html).toContain("<code>12 件</code>");
  });

  // Raw HTML in the Markdown is shown as text, so these come only from HTML handed in. Inside code or not is counted
  // by the tags opened and closed as walkHtml counts them (lib/reportText.ts), like indexReport and changeBlocks
  test("code is counted by walkHtml's open elements: self-closing, any case, closing tags with a space, outer closes", () => {
    expect(emphasizeQuantities("<code/>3件 2件")).toBe('<code/><span class="qty">3件</span> <span class="qty">2件</span>');
    expect(emphasizeQuantities("<CODE>3件</CODE> 2件")).toBe('<CODE>3件</CODE> <span class="qty">2件</span>');
    expect(emphasizeQuantities("<code>1件</code > 2件")).toBe('<code>1件</code > <span class="qty">2件</span>');
    expect(emphasizeQuantities("<code><pre></code> 3件")).toBe('<code><pre></code> <span class="qty">3件</span>');
    expect(emphasizeQuantities("<pre><code>1件</pre> 2件")).toBe('<pre><code>1件</pre> <span class="qty">2件</span>');
  });

  test("raw HTML is shown as text", () => {
    const r = render('<script>alert(1)</script>\n\ntext <b onclick="x">b</b>\n');
    expect(r.html).not.toContain("<script>");
    expect(r.html).not.toContain("<b ");
    expect(r.html).toContain("&lt;script&gt;");
  });

  test("relative images point at files next to the report", () => {
    expect(render("![chart](<img/a b.png>)\n").html).toContain('src="file:///base/dir/img/a%20b.png"');
    expect(render("![x](https://example.com/a.png)\n").html).toContain('src="https://example.com/a.png"');
  });

  test("blockquotes are notes", () => {
    expect(render("> note\n").html).toContain('<blockquote class="note">');
  });
});

describe("links", () => {
  test("only web, mail, anchors and relative paths become links", () => {
    expect(render("[a](https://x.test/) [b](mailto:a@x.test) [c](#s) [d](other.md)\n").html.match(/<a /g)?.length).toBe(4);
    const r = render("[bad](javascript:alert(1)) [app](file:///Applications/Calculator.app)\n");
    expect(r.html).not.toContain("<a ");
    expect(r.html).toContain("bad");
  });
});

describe("total rows", () => {
  test("a total row is set apart and left out of the bars", () => {
    const r = render("| model | time |\n| --- | --- |\n| a | 100 秒 |\n| b | 50 秒 |\n| 合計 | 150 秒 |\n");
    expect(r.html).toContain('<tr class="total-row"><td>合計</td><td class="num"><span class="num-value">150 秒</span></td></tr>');
    expect(r.html).toContain('style="width:100.0%"');
    expect(r.html).toContain('style="width:50.0%"');
  });
});
