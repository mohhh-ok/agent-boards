"use strict";
// ---------------- Comments ----------------
let comments = [];
let target = null;
let commentsError = null;
let activeId = null;
// The comment being written ({ selection, text, error }) and the one being changed ({ id, text, error }). Kept across
// re-renders, so nothing typed is lost when the report or the comments change
let draft = null;
let editing = null;
// The lost comments the user is being asked to delete ({ ids, error }), as they were when asked
let lostConfirm = null;
const $cards = document.getElementById("comment-cards");
const $comments = document.getElementById("comments");
const $commentsTitle = document.getElementById("comments-title");
const $commentsHint = document.getElementById("comments-hint");
const $commentsToggle = document.getElementById("comments-toggle");
const $commentsError = document.getElementById("comments-error");
const $lostJump = document.getElementById("lost-jump");
const $start = document.getElementById("comment-start");
const narrow = window.matchMedia("(max-width: 999px)");

function setComments(next) {
  comments = next.comments ?? comments;
  commentsError = next.commentsError ?? null;
  if ("delivery" in next) delivery = next.delivery;
  if (activeId !== null && !comments.some((c) => c.id === activeId)) activeId = null;
  if (editing !== null && !comments.some((c) => c.id === editing.id)) editing = null;
  $commentsError.hidden = commentsError === null;
  $commentsError.textContent = commentsError === null ? "" : T.commentsUnreadable(commentsError.path);
  paintMarks();
  renderCards();
  updateDelivery();
}

function renderCards() {
  const placed = comments.filter((c) => !c.lost);
  const lost = comments.filter((c) => c.lost);
  $commentsTitle.textContent = T.commentsTitle(comments.length);
  $commentsToggle.textContent = T.commentsToggle(comments.length);
  $commentsHint.textContent = target === null ? T.hintUnnamed : comments.length === 0 && draft === null ? T.hintEmpty : T.hintShort;
  // The title counts every comment; the lost ones are in a box at the top of the report, not in this column
  const $columnLost = document.getElementById("comments-lost");
  $columnLost.hidden = lost.length === 0;
  $columnLost.textContent = lost.length === 0 ? "" : T.lostInColumn(lost.length);
  const focused = document.activeElement;
  const refocus = focused?.closest?.(".comment-card")?.dataset.key ?? null;
  const refocusLost = focused?.closest?.("#lost-comments") ? (focused.dataset.focus ?? null) : null;
  const caret = focused?.tagName === "TEXTAREA" ? [focused.selectionStart, focused.selectionEnd] : null;

  const cards = placed.map((c) => buildCard(c));
  if (draft !== null) cards.push(buildDraftCard());
  $cards.replaceChildren(...cards);

  document.getElementById("lost-comments")?.remove();
  if (lost.length === 0) lostConfirm = null;
  if (lost.length > 0) {
    const box = document.createElement("section");
    box.className = "lost-comments";
    box.id = "lost-comments";
    box.dataset.ui = "";
    const head = document.createElement("div");
    head.className = "lost-head";
    const h = document.createElement("h2");
    h.textContent = T.lostTitle(lost.length);
    const deleteAll = document.createElement("button");
    deleteAll.type = "button";
    deleteAll.className = "text-button";
    deleteAll.id = "lost-delete-all";
    deleteAll.dataset.focus = "delete-all";
    deleteAll.textContent = T.deleteAllLost;
    deleteAll.setAttribute("aria-expanded", String(lostConfirm !== null));
    deleteAll.addEventListener("click", () => {
      lostConfirm = lostConfirm === null ? { ids: comments.filter((c) => c.lost).map((c) => c.id), error: "" } : null;
      renderCards();
      document.querySelector(`#lost-comments [data-focus="${lostConfirm === null ? "delete-all" : "cancel"}"]`)?.focus();
    });
    head.append(h, deleteAll);
    const hint = document.createElement("p");
    hint.className = "lost-hint";
    hint.textContent = T.lostHint;
    const list = document.createElement("div");
    list.className = "lost-list";
    list.append(...lost.map((c) => buildCard(c)));
    box.append(head);
    if (lostConfirm !== null) box.append(buildLostConfirm());
    box.append(hint, list);
    // Under the title, so it is seen first however long the report is
    const title = $report.querySelector("h1.report-title");
    if (title) title.after(box);
    else $report.prepend(box);
  }
  $lostJump.hidden = lost.length === 0;
  if (lost.length > 0) $lostJump.textContent = T.lostJump(lost.length);

  if (refocusLost !== null) document.querySelector(`#lost-comments [data-focus="${refocusLost}"]`)?.focus();
  if (refocus !== null) {
    const box = document.querySelector(`.comment-card[data-key="${CSS.escape(refocus)}"] textarea`);
    if (box) {
      box.focus();
      if (caret) box.setSelectionRange(caret[0], caret[1]);
    }
  }
  layoutCards();
}

function cardShell(key, id) {
  const card = document.createElement("article");
  card.className = "comment-card";
  card.dataset.key = key;
  if (id) card.dataset.id = id;
  return card;
}

function buildCard(c) {
  const card = cardShell(`c:${c.id}`, c.id);
  card.classList.toggle("is-active", c.id === activeId);
  const quote = document.createElement("button");
  quote.type = "button";
  quote.className = "comment-quote";
  quote.textContent = c.quote.replace(/\s+/g, " ").trim();
  if (!c.lost) quote.addEventListener("click", () => jumpTo(c.id));
  else quote.disabled = true;
  card.append(quote);
  if (c.originalQuote) {
    const was = document.createElement("p");
    was.className = "comment-original";
    was.textContent = T.originalText(c.originalQuote.replace(/\s+/g, " ").trim());
    card.append(was);
  }
  if (editing?.id === c.id) {
    card.append(...commentForm({
      text: editing.text,
      error: editing.error,
      onInput: (text) => (editing.text = text),
      onSave: (text) => saveEdit(c, text),
      onCancel: () => {
        editing = null;
        renderCards();
      },
    }));
  } else {
    const body = document.createElement("p");
    body.className = "comment-body";
    body.textContent = c.body;
    body.tabIndex = 0;
    const startEdit = () => {
      if (commentsError) return;
      editing = { id: c.id, text: c.body, error: "" };
      activeId = c.id;
      renderCards();
      document.querySelector(`.comment-card[data-key="c:${CSS.escape(c.id)}"] textarea`)?.focus();
    };
    body.addEventListener("click", startEdit);
    body.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        startEdit();
      }
    });
    card.append(body);
  }
  const foot = document.createElement("div");
  foot.className = "comment-foot";
  const sent = document.createElement("span");
  sent.className = "comment-sent" + (c.sentAt ? " is-sent" : "");
  // When sends of different times are on screen, the ones the last send added say so
  const latest = c.sentAt && delivery !== null && c.sentAt === delivery.at && comments.some((o) => o.sentAt && o.sentAt !== c.sentAt);
  sent.textContent = !c.sentAt ? T.notSent : latest ? T.sentLatest(timeOf(Date.parse(c.sentAt))) : T.sentAt(timeOf(Date.parse(c.sentAt)));
  const actions = document.createElement("span");
  if (c.lost) {
    const attach = document.createElement("button");
    attach.type = "button";
    attach.className = "text-button";
    attach.textContent = T.reattach;
    // Keep the selection in the report while clicking
    attach.addEventListener("mousedown", (e) => e.preventDefault());
    attach.addEventListener("click", () => reattach(c, card));
    actions.append(attach, " ");
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "text-button";
  remove.textContent = T.delete;
  remove.addEventListener("click", () => removeComment(c, card));
  actions.append(remove);
  foot.append(sent, actions);
  card.append(foot);
  const error = document.createElement("p");
  error.className = "form-error";
  error.setAttribute("role", "alert");
  card.append(error);
  card.addEventListener("click", (e) => {
    if (e.target.closest("button, textarea")) return;
    activate(c.id);
  });
  return card;
}

function buildDraftCard() {
  const card = cardShell("draft");
  card.classList.add("is-active");
  const quote = document.createElement("p");
  quote.className = "comment-quote";
  quote.textContent = readableQuote(draft.selection.start, draft.selection.end).replace(/\s+/g, " ").trim();
  card.append(quote, ...commentForm({
    text: draft.text,
    error: draft.error,
    onInput: (text) => (draft.text = text),
    onSave: saveDraft,
    onCancel: () => {
      draft = null;
      renderCards();
    },
  }));
  return card;
}

// Clicking elsewhere keeps what was typed
function commentForm({ text, error, onInput, onSave, onCancel }) {
  const box = document.createElement("textarea");
  box.className = "comment-input";
  box.rows = 2;
  box.placeholder = T.commentPlaceholder;
  box.value = text;
  box.addEventListener("input", () => onInput(box.value));
  const help = document.createElement("p");
  help.className = "comment-help";
  help.textContent = T.commentHelp;
  const problem = document.createElement("p");
  problem.className = "form-error";
  problem.setAttribute("role", "alert");
  problem.textContent = error ?? "";
  const actions = document.createElement("div");
  actions.className = "comment-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "plain-button";
  cancel.textContent = T.cancel;
  const save = document.createElement("button");
  save.type = "button";
  save.className = "primary-button";
  save.textContent = T.save;
  window.CommentCards.wireCommentInput({ input: box, ok: save, cancel, onSave, onCancel });
  actions.append(cancel, save);
  return [box, help, problem, actions];
}

async function commentOp(request) {
  const result = await window.__reportboardComment(request);
  if (!result.ok) {
    if (result.error === "unreadable") setComments({ comments, commentsError: { path: result.path } });
    throw new Error(result.error === "gone" ? T.selectionGone : result.error === "unreadable" ? T.commentsUnreadable(result.path) : result.error);
  }
  shownCommentsVersion = result.commentsVersion;
  return result;
}

async function saveDraft(text) {
  if (draft === null) return;
  draft.text = text;
  try {
    const result = await commentOp({ op: "add", selection: draft.selection, body: text, shown: shownStamp });
    draft = null;
    window.getSelection().removeAllRanges();
    setComments(result);
    return true;
  } catch (error) {
    draft.error = T.saveFailed(error?.message ?? error);
    renderCards();
    return false;
  }
}

async function saveEdit(c, text) {
  if (editing === null) return true;
  if (text === c.body) {
    editing = null;
    renderCards();
    return true;
  }
  try {
    const result = await commentOp({ op: "edit", id: c.id, body: text });
    editing = null;
    setComments(result);
    return true;
  } catch (error) {
    editing.text = text;
    editing.error = T.saveFailed(error?.message ?? error);
    renderCards();
    return false;
  }
}

async function removeComment(c, card) {
  try {
    const result = await commentOp({ op: "delete", id: c.id });
    if (editing?.id === c.id) editing = null;
    setComments(result);
  } catch (error) {
    card.querySelector(":scope > .form-error").textContent = T.saveFailed(error?.message ?? error);
  }
}

function buildLostConfirm() {
  const box = document.createElement("div");
  box.className = "lost-confirm";
  box.setAttribute("role", "alertdialog");
  const text = document.createElement("p");
  text.id = "lost-confirm-text";
  text.textContent = T.confirmDeleteLost(lostConfirm.ids.length);
  box.setAttribute("aria-labelledby", text.id);
  const actions = document.createElement("span");
  actions.className = "actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "plain-button";
  cancel.dataset.focus = "cancel";
  cancel.textContent = T.cancel;
  cancel.addEventListener("click", closeLostConfirm);
  const ok = document.createElement("button");
  ok.type = "button";
  ok.className = "plain-button danger-button";
  ok.dataset.focus = "delete";
  ok.textContent = T.delete;
  ok.addEventListener("click", deleteLost);
  actions.append(cancel, ok);
  const error = document.createElement("p");
  error.className = "form-error";
  error.setAttribute("role", "alert");
  error.textContent = lostConfirm.error;
  box.append(text, actions, error);
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    closeLostConfirm();
  });
  return box;
}

function closeLostConfirm() {
  lostConfirm = null;
  renderCards();
  document.getElementById("lost-delete-all")?.focus();
}

async function deleteLost() {
  if (lostConfirm === null) return;
  const asked = lostConfirm;
  try {
    const result = await commentOp({ op: "deleteLost", ids: asked.ids });
    if (lostConfirm === asked) lostConfirm = null;
    setComments(result);
  } catch (error) {
    asked.error = T.saveFailed(error?.message ?? error);
    renderCards();
  }
}

async function reattach(c, card) {
  const selection = selectionNow();
  if (selection === null) {
    card.querySelector(":scope > .form-error").textContent = T.reattachHint;
    return;
  }
  try {
    const result = await commentOp({ op: "reattach", id: c.id, selection, shown: shownStamp });
    window.getSelection().removeAllRanges();
    activeId = c.id;
    setComments(result);
  } catch (error) {
    card.querySelector(":scope > .form-error").textContent = T.saveFailed(error?.message ?? error);
  }
}

// What is being typed is saved before sending; false when it could not be
async function saveUnsaved() {
  if (draft !== null && draft.text.trim() !== "" && !(await saveDraft(draft.text.trim()))) return false;
  if (editing !== null) {
    const c = comments.find((x) => x.id === editing.id);
    if (c && editing.text.trim() !== "" && !(await saveEdit(c, editing.text.trim()))) return false;
  }
  return true;
}
