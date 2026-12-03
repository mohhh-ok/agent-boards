"use strict";
// ---------------- Sending to the AI ----------------
let delivery = null;
let aiWaiting = false;
const $sendOpen = document.getElementById("send-open");
const $sendPanel = document.getElementById("send-panel");
const $sendNote = document.getElementById("send-note");
const $sendSummary = document.getElementById("send-summary");
const $sendWaiting = document.getElementById("send-waiting");
const $sendError = document.getElementById("send-error");
const $sendDo = document.getElementById("send-do");
const $delivery = document.getElementById("delivery");
$sendNote.placeholder = T.notePlaceholder;

function updateSendPanel() {
  const fresh = comments.filter((c) => !c.sentAt).length + (draft !== null && draft.text.trim() !== "" ? 1 : 0);
  const count = comments.length + (draft !== null && draft.text.trim() !== "" ? 1 : 0);
  // After a send, what is new since is counted on the button, so a comment added later is not taken as sent
  $sendOpen.textContent = target !== null && delivery !== null && fresh > 0 ? T.sendToAiFresh(fresh) : T.sendToAi;
  // An unnamed window opens the form too, to say there why it cannot send
  $sendOpen.classList.toggle("is-unavailable", target === null);
  $sendOpen.title = target === null ? T.unnamedSend : "";
  $sendNote.disabled = target === null;
  $sendDo.disabled = target === null;
  $sendSummary.textContent = target === null ? T.unnamedSend : T.sendSummary(count, fresh);
  $sendWaiting.hidden = target === null;
  $sendWaiting.textContent = aiWaiting ? T.waiting : T.notWaiting;
}

// The last send of this window: when it was sent and when the AI took it, in the bar. While it is not taken and the
// AI is not waiting, a row under the bar says how to get it to the AI; right after a send from this page, it says
// where the answer comes
const ANSWER_HINT_MS = 20_000;
let sentHereAt = 0;
let answerHintTimer = null;
let sentHereCount = 0;
let sentHereFresh = 0;
function updateDelivery() {
  updateSendPanel();
  const $notice = document.getElementById("delivery-notice");
  if (delivery === null || target === null) {
    $delivery.textContent = "";
    $notice.hidden = true;
    return;
  }
  const received = Boolean(delivery.receivedAt);
  $delivery.textContent = received ? T.received(timeOf(Date.parse(delivery.receivedAt))) : T.sentWaiting(timeOf(Date.parse(delivery.at)));
  $delivery.className = received ? "delivery is-done" : "delivery";
  const stuck = !received && !aiWaiting;
  const justSent = Date.now() - sentHereAt < ANSWER_HINT_MS;
  $notice.hidden = !stuck && !justSent;
  $notice.textContent = justSent ? T.justSent(sentHereCount, sentHereFresh, stuck) : T.sentNotWaiting;
  // In a narrow window the comments are in a list the send closed; the confirmation opens it again
  if (justSent && narrow.matches) {
    const show = document.createElement("button");
    show.type = "button";
    show.className = "text-button notice-action";
    show.textContent = T.showSent;
    show.addEventListener("click", () => $comments.classList.add("is-open"));
    $notice.append(" ", show);
  }
  $notice.classList.toggle("is-fresh", justSent);
}

function openSendPanel() {
  // In a narrow window the list of comments would cover the form
  if (narrow.matches) $comments.classList.remove("is-open");
  $sendError.textContent = "";
  $sendDo.textContent = T.send;
  updateSendPanel();
  $sendPanel.hidden = false;
  $sendOpen.setAttribute("aria-expanded", "true");
  (target === null ? document.getElementById("send-cancel") : $sendNote).focus();
}

function closeSendPanel() {
  $sendPanel.hidden = true;
  $sendOpen.setAttribute("aria-expanded", "false");
}

$sendOpen.addEventListener("click", () => ($sendPanel.hidden ? openSendPanel() : closeSendPanel()));
document.getElementById("send-cancel").addEventListener("click", () => {
  closeSendPanel();
  $sendOpen.focus();
});
window.EnterKey.onPlainEnter($sendNote, () => $sendPanel.requestSubmit());
$sendPanel.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeSendPanel();
    $sendOpen.focus();
  }
});
$sendPanel.addEventListener("submit", async (event) => {
  event.preventDefault();
  $sendError.textContent = "";
  const note = $sendNote.value.trim();
  const unsaved = (draft !== null && draft.text.trim() !== "") || editing !== null;
  if (comments.length === 0 && note === "" && !unsaved) {
    $sendError.textContent = T.nothingToSend;
    return;
  }
  $sendDo.disabled = true;
  $sendDo.textContent = T.sending;
  try {
    if (!(await saveUnsaved())) throw new Error(draft?.error || editing?.error || "");
    const result = await window.__reportboardSendComments({ instruction: note });
    if (!result.ok) {
      const reason = { empty: T.nothingToSend, unnamed: T.unnamedSend, missing: T.reportMissing, unreadable: T.commentsUnreadable(result.path) }[result.error] ?? result.error;
      throw new Error(reason);
    }
    $sendNote.value = "";
    aiWaiting = result.waiting;
    shownCommentsVersion = result.commentsVersion;
    sentHereAt = Date.now();
    sentHereCount = result.comments.length;
    sentHereFresh = result.comments.filter((c) => c.sentAt === result.sentAt).length;
    clearTimeout(answerHintTimer);
    answerHintTimer = setTimeout(updateDelivery, ANSWER_HINT_MS + 50);
    setComments(result);
    closeSendPanel();
    if (result.markError) flashStatus(T.sentButNotMarked);
  } catch (error) {
    const message = error?.message ?? String(error);
    $sendError.textContent = message === "" ? T.sendFailed(T.saveFailed("")) : T.sendFailed(message);
  } finally {
    $sendDo.disabled = false;
    $sendDo.textContent = T.send;
  }
});
