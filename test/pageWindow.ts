import { Window } from "happy-dom";

// A happy-dom window to write a page into (scripts/inline-scripts.ts), at a URL of the form lib/windows.ts opens the
// page at
const open: Window[] = [];

export function pageWindow(): Window {
  const window = new Window({
    url: "http://localhost/?rid=test&lang=en",
    settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
  });
  open.push(window);
  return window;
}

export async function closePageWindows(): Promise<void> {
  for (const window of open.splice(0)) await window.happyDOM.close();
}
