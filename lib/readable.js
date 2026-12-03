// The text of a passage of a report as a person reads it, shared by reportboard.html (<script>, the quote of a new
// comment) and lib/reportText.ts (require, the comments the window process sends). Blocks and table cells written back
// to back in the HTML (a heading and the table under it, the cells of a row) have nothing between them in the report's
// text, so a line break goes between blocks and a space between cells, where no whitespace is. Where each block and
// cell starts is the caller's: the page reads it from the DOM, the window process from the report's index
(function () {
  // starts: [{ at, cell }], in any order; cell is false for a block. Where a block and a cell start at the same place,
  // the line break is kept
  function readableJoin(text, start, end, starts) {
    var breaks = new Map();
    for (var i = 0; i < starts.length; i++) {
      var at = starts[i].at;
      if (at <= start || at >= end) continue;
      if (!starts[i].cell) breaks.set(at, "\n");
      else if (!breaks.has(at)) breaks.set(at, " ");
    }
    var cuts = Array.from(breaks.keys()).sort(function (a, b) {
      return a - b;
    });
    var out = "";
    var from = start;
    for (var j = 0; j < cuts.length; j++) {
      out += text.slice(from, cuts[j]);
      if (!/\s$/.test(out)) out += breaks.get(cuts[j]);
      from = cuts[j];
    }
    return out + text.slice(from, end);
  }

  var api = { readableJoin: readableJoin };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.Readable = api;
})();
