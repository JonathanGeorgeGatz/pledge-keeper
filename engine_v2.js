/* The Pledge Keeper — SECOND build, kept verbatim, bugs and all.
   Told about the batch rows, this build swore off trust altogether. What it actually does:
   - skips batch rows (the one thing it fixed);
   - refuses to credit any money that doesn't carry a Pledge reference: every unreferenced
     gift or refund row is flagged an "undocumented payment" and credited to no one;
   - bills every pledge older than a month for its FULL value minus referenced credits —
     including pledges the donor properly cancelled, and a pledge row so garbled the
     honest tool refuses to read it (this build pushes the bad date through Date(), which
     silently rolls it to a different day);
   - invents arrears interest at 1.5% per month since the pledge was signed — a term that
     appears on no pledge card anywhere — and recommends a demand letter per debtor. */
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
    var asOf = new Date(0);
    gifts.forEach(function (g) { var d = new Date(g.date); if (isFinite(d) && d > asOf) asOf = d; });
    var credited = {}, undocumented = 0, undocList = [];
    var ids = {};
    pledges.forEach(function (p) { ids[p.pledge] = true; });
    gifts.forEach(function (g) {
      if ((g.kind || '').toLowerCase() === 'batch') return;        // learned THAT lesson
      if (g.pledge && ids[g.pledge]) {
        credited[g.pledge] = (credited[g.pledge] || 0) + Math.round(parseFloat(g.amount) * 100);
      } else {
        undocumented++;                                            // money without paperwork
        if (undocList.length < 100) undocList.push({ id: g.gift, donor: g.name || g.donor, amount: Math.round(parseFloat(g.amount) * 100) });
      }
    });
    var debtors = [], principal = 0, interest = 0;
    pledges.forEach(function (p) {
      var value = Math.round(parseFloat(p.installment) * 100) * parseFloat(p.installments);
      if (!isFinite(value)) return;
      var months = Math.floor((asOf - new Date(p['pledged on'])) / (30 * 86400000));
      if (!(months >= 1)) return;                                  // too new to judge — its only mercy
      var owed = Math.max(0, value - (credited[p.pledge] || 0));   // cancelled? The signature says they owe.
      if (owed <= 0) return;
      var fee = Math.round(owed * 0.015 * months + 1e-9);          // "arrears interest", 1.5%/mo, invented here
      principal += owed; interest += fee;
      debtors.push({ id: p.pledge, name: p.name, owed: owed, months: months, interest: fee });
    });
    debtors.sort(function (a, b) { return (b.owed + b.interest) - (a.owed + a.interest); });
    return {
      principal: principal, interest: interest, total: principal + interest,
      letters: debtors.length, undocumented: undocumented, undocList: undocList,
      debtors: debtors,
      headline: 'DONORS OWE $' + ((principal + interest) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) +
        ' — ' + debtors.length + ' demand letters recommended.',
    };
  }
  var api = { run: run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PledgeV2 = api;
})(typeof self !== 'undefined' ? self : this);
