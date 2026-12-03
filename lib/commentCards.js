// The comment cards beside the text, shared by textboard.html and reportboard.html (loaded via <script>, after
// enterKey.js) and by test/commentCards.test.ts via require. How each page builds and styles its cards stays its own
(function () {
  var GAP = 8;

  // items: [{ card, want }] in the order they are stacked; want is the top the card would have level with its text.
  // A card that would overlap the one before it is moved down. Returns the bottom of the last card
  function stackCards(items) {
    var bottom = 0;
    items.forEach(function (item) {
      var top = Math.max(item.want, bottom);
      item.card.style.top = top + "px";
      bottom = top + item.card.offsetHeight + GAP;
    });
    return bottom;
  }

  // The input of a new comment: Enter or the OK button saves what was typed unless it is blank, Shift+Enter starts a
  // new line, Esc or the cancel button gives up
  function wireCommentInput(params) {
    var input = params.input;
    var save = function () {
      var text = input.value.trim();
      if (text !== "") params.onSave(text);
    };
    var cancel = function () {
      params.onCancel();
    };
    enterKey().onPlainEnter(input, save);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    });
    params.ok.addEventListener("click", save);
    params.cancel.addEventListener("click", cancel);
  }

  function enterKey() {
    return typeof window !== "undefined" && window.EnterKey ? window.EnterKey : require("../enterKey.js");
  }

  var api = { stackCards: stackCards, wireCommentInput: wireCommentInput };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.CommentCards = api;
})();
