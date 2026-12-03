// For verification and the page tests: a window's page with its <script src="…"> and <link rel="stylesheet"> files
// (relative to the repository) written into it, for a page served over http or written into happy-dom, where the
// window's relative paths do not load
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");

const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

// The files only the page uses are in the directory named after it (reportboard.html: reportboard/)
const ownDir = (page: string) => `${page.replace(/\.html$/, "")}/`;

const SCRIPT = /<script src="([^"]+)"><\/script>(\n?)/g;

// The page's own scripts (reportboard/…), in the order the page loads them
export function ownScripts(page: string): string[] {
  return [...read(page).matchAll(SCRIPT)].map(([, src]) => src).filter((src) => src.startsWith(ownDir(page)));
}

// joinOwnScripts: the page's own scripts, where they follow one another, become one <script>. happy-dom runs each
// script inside a function of its own, so the top-level names of one would not be seen by the next as in a browser.
// ownScriptsUpTo: the page as it stands while it loads, its own scripts after this one not loaded yet
export function pageWithScripts(page: string, { joinOwnScripts = false, ownScriptsUpTo }: { joinOwnScripts?: boolean; ownScriptsUpTo?: string } = {}): string {
  const own = ownDir(page);
  const html = read(page).replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href: string) => `<style>\n${read(href)}</style>`);
  let out = "";
  let at = 0;
  let joined: string[] = [];
  let loading = true;
  const endJoined = () => {
    if (joined.length > 0) out += `<script>${joined.join("")}</script>\n`;
    joined = [];
  };
  for (const { 0: tag, 1: src, 2: newline, index } of html.matchAll(SCRIPT)) {
    if (index !== at) endJoined();
    out += html.slice(at, index);
    at = index + tag.length;
    if (src.startsWith(own) && !loading) continue;
    if (src === ownScriptsUpTo) loading = false;
    if (joinOwnScripts && src.startsWith(own)) joined.push(read(src));
    else {
      endJoined();
      out += `<script>${read(src)}</script>${newline}`;
    }
  }
  endJoined();
  return out + html.slice(at);
}

// The page's own code, for checks that it leaves a shared handling to the shared files: the HTML (html) and the HTML
// with the files of the page's directory (code)
export function pageOwnCode(page: string): { html: string; code: string } {
  const html = read(page);
  const dir = ownDir(page);
  const files = existsSync(resolve(ROOT, dir)) ? readdirSync(resolve(ROOT, dir)).sort().map((name) => read(dir + name)) : [];
  return { html, code: [html, ...files].join("\n") };
}
