// For verification and the page tests: a window's page with its <script src="…"> and <link rel="stylesheet"> files
// (relative to the repository) written into it, for a page served over http or written into happy-dom, where the
// window's relative paths do not load
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");

const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

const isOwn = (page: string, src: string) => src.startsWith(`${page.replace(/\.html$/, "")}/`);

const SCRIPT = /<script src="([^"]+)"><\/script>(\n?)/g;

export function ownScripts(page: string): string[] {
  return [...read(page).matchAll(SCRIPT)].map(([, src]) => src).filter((src) => isOwn(page, src));
}

// joinOwnScripts: the page's own scripts, where they follow one another, become one <script>. happy-dom runs each
// script inside a function of its own, so the top-level names of one would not be seen by the next as in a browser.
// ownScriptsUpTo: the page as it stands while it loads, its own scripts after this one not loaded yet
export function pageWithScripts(page: string, { joinOwnScripts = false, ownScriptsUpTo }: { joinOwnScripts?: boolean; ownScriptsUpTo?: string } = {}): string {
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
    const own = isOwn(page, src);
    if (own && !loading) continue;
    if (src === ownScriptsUpTo) loading = false;
    if (joinOwnScripts && own) joined.push(read(src));
    else {
      endJoined();
      out += `<script>${read(src)}</script>${newline}`;
    }
  }
  endJoined();
  return out + html.slice(at);
}

// code is the HTML with its own scripts only: a file of the page's directory the HTML does not load does not run in
// the window, and the stylesheets hold no handling
export function pageOwnCode(page: string): { html: string; code: string } {
  const html = read(page);
  return { html, code: [html, ...ownScripts(page).map(read)].join("\n") };
}
