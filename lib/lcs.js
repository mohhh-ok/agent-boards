// A longest common subsequence of two lists, shared by reportboard.html (<script>, the changes within an earlier text)
// and lib/changeMarks.ts (require, the blocks of two versions)
(function () {
  // match[j]: the i with a[i] === b[j] that b[j] is paired with on one longest common subsequence, or -1. Where two
  // ways are as long, an item of a is left out before one of b. null when a.length * b.length is over maxCells (the
  // table would take too long and too much memory), and when both are longer than a table cell of 16 bits can count
  function lcsMatch(a, b, maxCells) {
    if (a.length * b.length > maxCells || Math.min(a.length, b.length) > 0xffff) return null;
    var match = b.map(function () {
      return -1;
    });
    if (a.length === 0 || b.length === 0) return match;
    var width = b.length + 1;
    var lcs = new Uint16Array((a.length + 1) * width);
    for (var i = a.length - 1; i >= 0; i--) {
      for (var j = b.length - 1; j >= 0; j--) {
        lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
      }
    }
    for (var x = 0, y = 0; x < a.length && y < b.length; ) {
      if (a[x] === b[y]) {
        match[y] = x;
        x++;
        y++;
      } else if (lcs[(x + 1) * width + y] >= lcs[x * width + y + 1]) x++;
      else y++;
    }
    return match;
  }

  var api = { lcsMatch: lcsMatch };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.Lcs = api;
})();
