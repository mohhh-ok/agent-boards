// For verification and the page tests: a window's page with its <script src="…"> and <link rel="stylesheet"> files
// (relative to the repository) written into it, for a page served over http or written into happy-dom, where the
// window's relative paths do not load
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");

const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

// joinScriptsIn: a directory whose scripts, where they follow one another, become one <script>. happy-dom runs each
// script inside a function of its own, so the top-level names of one would not be seen by the next as in a browser
export function pageWithScripts(page: string, { joinScriptsIn }: { joinScriptsIn?: string } = {}): string {
  let html = read(page).replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href: string) => `<style>\n${read(href)}</style>`);
  if (joinScriptsIn !== undefined) {
    const prefix = joinScriptsIn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const run = new RegExp(`(?:<script src="${prefix}[^"]+"></script>\\n?)+`, "g");
    html = html.replace(run, (tags) => {
      const sources = [...tags.matchAll(/<script src="([^"]+)"><\/script>/g)].map(([, src]) => read(src));
      return `<script>${sources.join("")}</script>\n`;
    });
  }
  return html.replace(/<script src="([^"]+)"><\/script>/g, (_, src: string) => `<script>${read(src)}</script>`);
}

// The page's own code, for checks that it leaves a shared handling to the shared files: the HTML and the files in the
// directory named after the page (reportboard.html: reportboard/)
export function pageOwnCode(page: string): string {
  const dir = resolve(ROOT, page.replace(/\.html$/, ""));
  const files = existsSync(dir) ? readdirSync(dir).sort().map((name) => readFileSync(join(dir, name), "utf8")) : [];
  return [read(page), ...files].join("\n");
}
