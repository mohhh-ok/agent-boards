"use strict";
const params = new URLSearchParams(location.search);
const rid = params.get("rid");
const lang = params.get("lang") === "ja" || (params.get("lang") === null && navigator.language.startsWith("ja")) ? "ja" : "en";
const T = STRINGS[lang];
document.documentElement.lang = lang;
for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = T[el.dataset.i18n];
const isMac = /Mac/.test(navigator.platform);

const $report = document.getElementById("report");
const $toc = document.getElementById("toc");
const $tocList = document.getElementById("toc-list");
const $status = document.getElementById("status");
let statusTimer = null;

function timeOf(ms) {
  return new Date(ms).toLocaleTimeString(lang === "ja" ? "ja-JP" : "en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function setStatus(text, kind) {
  $status.textContent = text;
  $status.className = "status" + (kind ? ` is-${kind}` : "");
}

function flashStatus(text) {
  setStatus(text, "fresh");
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => setStatus(T.openedAt(timeOf(shownModifiedAt))), 4000);
}

// Rows are keyed by their name, so the ones the user opened stay open when the file is reloaded
function openRowKeys() {
  return new Set([...document.querySelectorAll(".ledger-row.is-open .ledger-name")].map((el) => el.textContent));
}

// The report's text as the window process made it (lib/reportText.ts): a selection's quote and context are taken from it
let reportText = "";

function render(report, { keepOpen }) {
  document.getElementById("file").textContent = report.name;
  document.getElementById("dir").textContent = report.dir;
  document.title = report.title ?? report.name;
  $report.innerHTML = report.html;
  reportText = report.text ?? "";
  target = report.target ?? null;

  $tocList.replaceChildren(
    ...report.headings.map((h) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = `#${h.id}`;
      a.textContent = h.text;
      li.append(a);
      return li;
    }),
  );
  $toc.hidden = report.headings.length < 2;

  // Every row gets its open/close button here; measureRows decides whether it is shown.
  // What the page adds is marked data-ui, so it is not counted as the report's text
  for (const row of document.querySelectorAll(".ledger-row")) {
    const body = row.querySelector(".ledger-body");
    if (body) {
      const text = document.createElement("div");
      text.className = "ledger-text";
      text.append(...body.childNodes);
      body.append(text);
    }
    const more = document.createElement("button");
    more.type = "button";
    more.className = "ledger-more";
    more.dataset.ui = "";
    row.append(more);
    setRowOpen(row, keepOpen.has(row.querySelector(".ledger-name").textContent));
  }
  for (const th of $report.querySelectorAll("th.num")) th.title = T.columnScale;
  for (const list of $report.querySelectorAll(":scope > ul, :scope > ol:not(.ledger)")) {
    list.classList.toggle("is-long", list.children.length >= 6);
  }
  for (const ledger of document.querySelectorAll(".ledger")) {
    const tools = document.createElement("div");
    tools.className = "ledger-tools";
    tools.dataset.ui = "";
    const scale = document.createElement("span");
    scale.className = "ledger-scale";
    if (ledger.dataset.max) {
      // The largest value and its unit stay on one line
      const [before, after = ""] = T.barScale("\u0000").split("\u0000");
      const qty = document.createElement("span");
      qty.className = "qty";
      qty.textContent = `${ledger.dataset.max} ${ledger.dataset.unit}`.trim();
      scale.append(before, qty, after);
    }
    const all = document.createElement("button");
    all.type = "button";
    all.className = "text-button ledger-all";
    tools.append(scale, all);
    ledger.before(tools);
  }
  measureRows();
  updateCurrentSection();
}

// A row can be opened only when its details are longer than the two lines shown
function measureRows() {
  for (const row of document.querySelectorAll(".ledger-row")) {
    const text = row.querySelector(".ledger-text");
    const name = row.querySelector(".ledger-name");
    const wasOpen = row.classList.contains("is-open");
    row.classList.remove("is-open");
    const clipped = (text !== null && text.scrollHeight > text.clientHeight + 1) || name.scrollHeight > name.clientHeight + 1;
    if (wasOpen) row.classList.add("is-open");
    row.classList.toggle("has-more", clipped);
    setRowOpen(row, wasOpen && clipped);
  }
  for (const tools of document.querySelectorAll(".ledger-tools")) {
    const rows = [...tools.nextElementSibling.querySelectorAll(".ledger-row.has-more")];
    tools.querySelector(".ledger-all").hidden = rows.length === 0;
    const allOpen = rows.length > 0 && rows.every((r) => r.classList.contains("is-open"));
    tools.querySelector(".ledger-all").textContent = allOpen ? T.closeAll : T.openAll;
  }
}

function setRowOpen(row, open) {
  row.classList.toggle("is-open", open);
  row.querySelector(".ledger-more").setAttribute("aria-label", open ? T.less : T.more);
  row.querySelector(".ledger-more").title = open ? T.less : T.more;
}

document.addEventListener("click", (event) => {
  const link = event.target.closest("a[href]");
  if (link) {
    event.preventDefault();
    const href = link.getAttribute("href");
    if (href.startsWith("#")) document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ block: "start" });
    else window.__reportboardOpen(href);
    return;
  }
  const all = event.target.closest(".ledger-all");
  if (all) {
    const rows = [...all.parentElement.nextElementSibling.querySelectorAll(".ledger-row.has-more")];
    const open = !rows.every((r) => r.classList.contains("is-open"));
    for (const row of rows) setRowOpen(row, open);
    measureRows();
    layoutCards();
    return;
  }
  // Clicking commented text brings its comment forward instead of opening or closing the row
  if (event.target.closest(".comment-mark")) return;
  const row = event.target.closest(".ledger-row.has-more");
  // Selecting text inside a row should not toggle it
  if (row && String(window.getSelection()).length === 0) {
    setRowOpen(row, !row.classList.contains("is-open"));
    measureRows();
    layoutCards();
  }
});

function updateCurrentSection() {
  const links = [...$tocList.querySelectorAll("a")];
  if (links.length === 0) return;
  let current = links[0];
  for (const a of links) {
    const heading = document.getElementById(a.getAttribute("href").slice(1));
    if (heading && heading.getBoundingClientRect().top < 120) current = a;
  }
  // Scrolled to the end: the last sections may never reach the top. Not at the top of the page, where nothing has been scrolled
  if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) current = links[links.length - 1];
  for (const a of links) a.classList.toggle("is-current", a === current);
}
window.addEventListener("scroll", updateCurrentSection, { passive: true });
// Opening a row changes the page's height without a scroll
new ResizeObserver(() => {
  updateCurrentSection();
  layoutCards();
}).observe(document.body);
// The bar wraps in a narrow window, and the line about the last send lies under it; what sticks or scrolls under them
// follows (the contents, the list of comments, jumps to a heading). The report itself is not moved
const $topbar = document.querySelector(".topbar");
const $deliveryNotice = document.getElementById("delivery-notice");
const barObserver = new ResizeObserver(() => {
  const notice = $deliveryNotice.hidden ? 0 : $deliveryNotice.offsetHeight;
  document.documentElement.style.setProperty("--bar-h", `${$topbar.offsetHeight + notice}px`);
});
barObserver.observe($topbar);
barObserver.observe($deliveryNotice);
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    measureRows();
    layoutCards();
  }, 100);
});
