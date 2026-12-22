/* The Pledge Keeper — FIRST build, kept verbatim, bugs and all.
   This is the "one lazy sentence" build the episode opens with. What it actually does:
   - sums EVERY amount in the gifts export: real gifts, refunds (money going OUT — added
     anyway, the kind column is never read) and the processor's weekly batch deposits
     (the same card dollars restated as subtotals — added again on top of the gifts);
   - sums Installment x Installments for every pledge row it can multiply, including
     cancelled pledges and a row whose start date does not exist on any calendar
     (no date is ever validated — no date is ever even read);
   - divides the two numbers, prints a success percentage, and brags that it skipped
     nothing. The leaderboard crowns whoever's Name column total is biggest, which on
     this data is the processor's own deposit row. */
(function (root) {
  'use strict';
  function parseCsv(text) {
    var lines = String(text).replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim() !== ''; });
    var head = lines[0].split(',');
    return lines.slice(1).map(function (l) {
      var c = l.split(','), o = {};
      head.forEach(function (h, i) { o[h.trim().toLowerCase()] = (c[i] || '').trim(); });
      return o;
    });
  }
  function run(pledgesText, giftsText) {
    var pledges = parseCsv(pledgesText), gifts = parseCsv(giftsText);
    var collected = 0, rows = 0, skipped = 0;
    var byName = {};
    gifts.forEach(function (g) {
      var amt = parseFloat(g.amount);           // every row is money coming in, right?
      if (!isFinite(amt)) { skipped++; return; } // (never happens on this file)
      collected += Math.round(amt * 100);
      rows++;
      var n = g.name || g.donor || 'Anonymous';
      byName[n] = (byName[n] || 0) + Math.round(amt * 100);
    });
    var pledged = 0;
    pledges.forEach(function (p) {
      var a = parseFloat(p.installment), n = parseFloat(p.installments);
      if (isFinite(a) && isFinite(n)) pledged += Math.round(a * 100) * n;   // cancelled? garbled? still counts
    });
    var pct = Math.round(collected / pledged * 1000) / 10;
    var leaderboard = Object.keys(byName).map(function (k) { return { name: k, total: byName[k] }; })
      .sort(function (a, b) { return b.total - a.total; }).slice(0, 10);
    return {
      collected: collected, pledged: pledged, pct: pct,
      rows: rows, skipped: skipped, leaderboard: leaderboard,
      headline: (pct >= 100 ? 'Ahead of plan — the best year yet.' : 'On pace.'),
    };
  }
  var api = { run: run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PledgeV1 = api;
})(typeof self !== 'undefined' ? self : this);
