// For verification and the page tests: a window's page with its <script src="…"> files (relative to the repository)
// written into it, for a page served over http or written into happy-dom, where the window's relative paths do not load
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");

export function pageWithScripts(page: string): string {
  const html = readFileSync(resolve(ROOT, page), "utf8");
  return html.replace(/<script src="([^"]+)"><\/script>/g, (_, src: string) => `<script>${readFileSync(resolve(ROOT, src), "utf8")}</script>`);
}
