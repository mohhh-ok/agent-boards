"use strict";
// ---------------- Polling ----------------
// The version of the file on screen ({ mtimeMs, size }), sent with every poll: the window sends a new rendering until
// the page has shown it, so a rendering that failed or was lost is not skipped (docs/design.md "書き換えた版を取りこぼさない")
let shownStamp = null;
// The same for the comments (the window's commentsVersion)
let shownCommentsVersion = null;
let shownModifiedAt = 0;
// A poll that never answers would stop the polling; after this long the next one starts anyway
const POLL_STALL_MS = 10_000;

// Bound functions that return nothing may never settle, so this one is not awaited
function logToWindow(text) {
  Promise.resolve(window.__reportboardLog?.(text)).catch(() => {});
}

// Tried again on every poll; logged once per message
let lastFailure = null;
function failedToRender(message) {
  setStatus(T.renderFailed(message), "warn");
  if (message !== lastFailure) logToWindow(`could not show the new version: ${message}`);
  lastFailure = message;
}

// After a rendering failed half-way, the screen holds a half-built version: the next try compares with, and scrolls
// back to, the last version shown in full
let failedBefore = null;

// The comment whose card the user is looking at stays where it was on the screen when the report changes
function cardInView() {
  const active = activeId === null ? null : document.querySelector(`.comment-card[data-id="${CSS.escape(activeId)}"]`);
  return active ? { id: activeId, top: active.getBoundingClientRect().top } : null;
}

async function poll() {
  let stall = null;
  try {
    const asked = window.__reportboardPoll(shownStamp, shownCommentsVersion, shownMarksVersion);
    const result = await Promise.race([
      asked,
      new Promise((_, reject) => {
        stall = setTimeout(() => {
          // An answer that comes after all may carry a replace request, which the window has already taken
          Promise.resolve(asked).then((late) => late?.replaceUrl && location.replace(late.replaceUrl)).catch(() => {});
          reject(new Error("the window did not answer"));
        }, POLL_STALL_MS);
      }),
    ]);
    if (result.replaceUrl) {
      location.replace(result.replaceUrl);
      return;
    }
    if (result.waiting !== aiWaiting) {
      aiWaiting = result.waiting;
      updateDelivery();
    }
    if (result.comments) {
      shownCommentsVersion = result.comments.commentsVersion;
      setComments(result.comments);
    }
    if (result.marks) setMarks(result.marks);
    if (result.missing) setStatus(T.missing, "warn");
    else if (result.renderError) failedToRender(result.renderError);
    else if (result.report) {
      const before = failedBefore ?? { y: window.scrollY, card: cardInView() };
      try {
        render(result.report, { keepOpen: openRowKeys() });
        setMarks(result.report);
        setComments(result.report);
      } catch (error) {
        failedBefore = before;
        window.scrollTo(0, before.y);
        failedToRender(error?.message ?? String(error));
        return;
      }
      failedBefore = null;
      shownStamp = result.report.stamp;
      shownCommentsVersion = result.report.commentsVersion;
      shownModifiedAt = result.report.modifiedAt;
      lastFailure = null;
      window.scrollTo(0, before.y);
      if (before.card) {
        const card = document.querySelector(`.comment-card[data-id="${CSS.escape(before.card.id)}"]`);
        const shift = card ? card.getBoundingClientRect().top - before.card.top : 0;
        if (Math.abs(shift) > 1) window.scrollBy(0, shift);
      }
      flashStatus(T.reloaded(timeOf(Date.now())));
    } else if ($status.classList.contains("is-warn")) setStatus("");
  } catch (error) {
    logToWindow(`poll failed: ${error?.message ?? error}`);
  } finally {
    clearTimeout(stall);
    setTimeout(poll, 500);
  }
}

let loadError = null;
(async () => {
  try {
    const report = await window.__reportboardLoad(rid);
    if (report.error) throw new Error(report.error);
    render(report, { keepOpen: new Set() });
    setMarks(report);
    setComments(report);
    shownStamp = report.stamp;
    shownCommentsVersion = report.commentsVersion;
    shownModifiedAt = report.modifiedAt;
    setStatus(T.openedAt(timeOf(report.modifiedAt)));
    loadError = null;
  } catch (error) {
    loadError = error?.message ?? String(error);
    $report.innerHTML = "";
    const p = document.createElement("p");
    p.className = "message is-error";
    p.textContent = `${T.loadFailed}: ${loadError}`;
    $report.append(p);
  }
  // Not awaited: a bound function that returns nothing may never settle its promise, and polling must start anyway
  Promise.resolve(window.__reportboardReady(rid, loadError)).catch(() => {});
  setTimeout(poll, 500);
})();
