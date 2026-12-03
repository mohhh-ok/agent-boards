import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { ownScripts, pageWithScripts } from "../scripts/inline-scripts.ts";

// The window loads the page's files as separate scripts, and the page may be drawn between two of them. What the files
// loaded so far register at the top level and the browser calls without the user doing anything (observers, timers,
// window events) must not use a name of a file not loaded yet. happy-dom does not call ResizeObserver, so the test
// keeps the callbacks and calls them itself
const BEFORE = `<script>
window.__errors = [];
window.addEventListener("error", (event) => __errors.push(String(event.error?.message ?? event.message)));
window.__resized = [];
window.ResizeObserver = class {
  constructor(callback) { __resized.push(callback); }
  observe() {}
  unobserve() {}
  disconnect() {}
};
</script>`;

const windows: Window[] = [];
afterEach(async () => {
  for (const window of windows.splice(0)) await window.happyDOM.close();
});

const files = ownScripts("reportboard.html");

test("the page has its own scripts to load in order", () => {
  expect(files.length).toBeGreaterThan(1);
});

for (const last of files.slice(0, -1)) {
  test(`loaded up to ${last}, the browser's own calls use only what is loaded`, async () => {
    const window = new Window({
      url: "http://localhost/?rid=test&lang=en",
      settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
    });
    windows.push(window);
    const page = pageWithScripts("reportboard.html", { joinOwnScripts: true, ownScriptsUpTo: last });
    window.document.write(page.replace("<script>", `${BEFORE}\n<script>`));
    const w = window as unknown as { __errors: string[]; __resized: (() => void)[] };
    expect(w.__errors).toEqual([]);
    for (const callback of w.__resized) {
      try {
        callback();
      } catch (error) {
        w.__errors.push((error as Error).message);
      }
    }
    for (const type of ["resize", "scroll", "load", "pageshow", "focus", "blur"]) window.dispatchEvent(new window.Event(type));
    for (const type of ["selectionchange", "visibilitychange", "DOMContentLoaded"]) window.document.dispatchEvent(new window.Event(type));
    await Bun.sleep(300);
    expect(w.__errors).toEqual([]);
  });
}
