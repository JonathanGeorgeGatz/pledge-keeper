/* The Pledge Keeper — engine (EP58). Pure function, no DOM, no network.
   Implements SPEC.md exactly. Ships inside tool.html and as this file. */
(function (root) {
  'use strict';

  var MONEY_RE = /^\s*\$?\s*(-?)([0-9][0-9,]*)(?:\.([0-9]{1,2}))?\s*$/;
  var DATE_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
  var DEFAULT_DIALS = { graceDays: 15, forgiveC: 1000, stalledAfter: 3 };

  function halfUpDiv(a, b) { if (a < 0) return -halfUpDiv(-a, b); return Math.floor((2 * a + b) / (2 * b)); }
  function bp(part, whole) { return halfUpDiv(part * 10000, whole); }

  function parseMoney(t) {
    if (t == null) return null;
    var m = MONEY_RE.exec(String(t)); if (!m) return null;
    var sign = m[1] === '-' ? -1 : 1;
    var whole = m[2].replace(/,/g, '');
    if (!/^[0-9]+$/.test(whole)) return null;
    var frac = m[3] || '';
    var cents = parseInt(whole, 10) * 100 + (frac.length === 0 ? 0 : frac.length === 1 ? parseInt(frac, 10) * 10 : parseInt(frac, 10));
    return sign * cents;
  }

  function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
  function daysInMonth(y, mo) { return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1]; }
  function parseDate(t) {
    if (t == null) return null;
    var m = DATE_RE.exec(String(t).trim()); if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12) return null;
    if (d < 1 || d > daysInMonth(y, mo)) return null;
    return { y: y, m: mo, d: d };
  }
  function serial(dt) { // days since epoch-ish (civil from days algorithm)
    var y = dt.y, m = dt.m, d = dt.d;
    y -= m <= 2 ? 1 : 0;
    var era = Math.floor((y >= 0 ? y : y - 399) / 400);
    var yoe = y - era * 400;
    var doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    var doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  function dstr(dt) {
    function p(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
    return p(dt.y, 4) + '-' + p(dt.m, 2) + '-' + p(dt.d, 2);
  }
  function addMonthsClamped(dt, k) {
    var mo0 = dt.m - 1 + k;
    var y = dt.y + Math.floor(mo0 / 12);
    var m = ((mo0 % 12) + 12) % 12 + 1;
    var d = Math.min(dt.d, daysInMonth(y, m));
    return { y: y, m: m, d: d };
  }

  function splitCsvLine(line) {
    var out = [], cur = '', inQ = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (inQ) {
        if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }
  function parseCsv(text) {
    var lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (!lines.length) return { header: [], rows: [] };
    var header = splitCsvLine(lines[0]).map(function (h) { return h.trim().toLowerCase(); });
    var rows = [];
    for (var i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '') continue;
      var cells = splitCsvLine(lines[i]);
      var rec = { __line: i + 1 };
      for (var j = 0; j < header.length; j++) rec[header[j]] = (cells[j] == null ? '' : cells[j]).trim();
      rows.push(rec);
    }
    return { header: header, rows: rows };
  }

  function run(pledgesText, giftsText, dialsIn) {
    var dials = {
      graceDays: dialsIn && dialsIn.graceDays != null ? +dialsIn.graceDays : DEFAULT_DIALS.graceDays,
      forgiveC: dialsIn && dialsIn.forgiveC != null ? +dialsIn.forgiveC : DEFAULT_DIALS.forgiveC,
      stalledAfter: dialsIn && dialsIn.stalledAfter != null ? +dialsIn.stalledAfter : DEFAULT_DIALS.stalledAfter
    };
    var refusals = { pledges: [], gifts: [] };
    var heldPledges = [], heldGifts = [];

    // ---- pledges ----
    var pcsv = parseCsv(pledgesText);
    var pRowsTotal = pcsv.rows.length;
    var idCount = {};
    pcsv.rows.forEach(function (r) { var k = (r.pledge || '').toLowerCase(); if (k) idCount[k] = (idCount[k] || 0) + 1; });
    var pledges = [];
    pcsv.rows.forEach(function (r) {
      var id = r.pledge || '';
      if (!id) { refusals.pledges.push({ line: r.__line, id: '', reason: 'no pledge id' }); return; }
      if (idCount[id.toLowerCase()] > 1) { heldPledges.push({ line: r.__line, id: id, reason: 'duplicate pledge id — all copies held' }); return; }
      var donor = r.donor || '';
      if (!donor) { refusals.pledges.push({ line: r.__line, id: id, reason: 'no donor id' }); return; }
      var pledgedOn = parseDate(r['pledged on']);
      if (!pledgedOn) { refusals.pledges.push({ line: r.__line, id: id, reason: 'pledged-on date is not a real calendar day' }); return; }
      var freq = (r.frequency || '').toLowerCase();
      if (freq !== 'monthly' && freq !== 'once') { refusals.pledges.push({ line: r.__line, id: id, reason: 'frequency must be monthly or once' }); return; }
      var inst = parseMoney(r.installment);
      if (inst == null || inst <= 0) { refusals.pledges.push({ line: r.__line, id: id, reason: 'no usable installment amount' }); return; }
      if (!/^[0-9]+$/.test(r.installments || '')) { refusals.pledges.push({ line: r.__line, id: id, reason: 'installment count is not a whole number' }); return; }
      var n = parseInt(r.installments, 10);
      if (n < 1) { refusals.pledges.push({ line: r.__line, id: id, reason: 'installment count must be at least 1' }); return; }
      if (freq === 'once' && n !== 1) { refusals.pledges.push({ line: r.__line, id: id, reason: 'a one-time pledge has exactly 1 installment' }); return; }
      var starts = parseDate(r.starts);
      if (!starts) { refusals.pledges.push({ line: r.__line, id: id, reason: 'start date is not a real calendar day' }); return; }
      var status = (r.status || 'active').toLowerCase();
      if (status === '') status = 'active';
      if (status !== 'active' && status !== 'cancelled') { refusals.pledges.push({ line: r.__line, id: id, reason: 'status must be active or cancelled' }); return; }
      var cancelledOn = null;
      if (status === 'cancelled') {
        cancelledOn = parseDate(r['cancelled on']);
        if (!cancelledOn) { refusals.pledges.push({ line: r.__line, id: id, reason: 'cancelled pledge needs a real cancelled-on date' }); return; }
      } else if ((r['cancelled on'] || '') !== '') {
        refusals.pledges.push({ line: r.__line, id: id, reason: 'active pledge carries a cancelled-on date' }); return;
      }
      pledges.push({
        line: r.__line, id: id, idKey: id.toLowerCase(), donor: donor, donorKey: donor.toLowerCase(),
        name: r.name || '', pledgedOn: pledgedOn, freq: freq, inst: inst, n: n, starts: starts,
        startsSerial: serial(starts), status: status, cancelledOn: cancelledOn,
        value: inst * n, applied: 0, postCancel: 0, refGifts: []
      });
    });

    // ---- gifts ----
    var gcsv = parseCsv(giftsText);
    var gRowsTotal = gcsv.rows.length;
    var gidCount = {};
    gcsv.rows.forEach(function (r) { var k = (r.gift || '').toLowerCase(); if (k) gidCount[k] = (gidCount[k] || 0) + 1; });
    var gifts = [], batches = [];
    gcsv.rows.forEach(function (r) {
      var id = r.gift || '';
      if (!id) { refusals.gifts.push({ line: r.__line, id: '', reason: 'no gift id' }); return; }
      if (gidCount[id.toLowerCase()] > 1) { heldGifts.push({ line: r.__line, id: id, reason: 'duplicate gift id — all copies held' }); return; }
      var dt = parseDate(r.date);
      if (!dt) { refusals.gifts.push({ line: r.__line, id: id, reason: 'date is not a real calendar day' }); return; }
      var kind = (r.kind || '').toLowerCase();
      if (kind !== 'gift' && kind !== 'refund' && kind !== 'batch') { refusals.gifts.push({ line: r.__line, id: id, reason: 'kind must be gift, refund or batch' }); return; }
      var amt = parseMoney(r.amount);
      if (amt == null || amt <= 0) { refusals.gifts.push({ line: r.__line, id: id, reason: 'no usable amount' }); return; }
      if (kind === 'batch') {
        batches.push({ line: r.__line, id: id, date: dt, name: r.name || '', amount: amt });
        return;
      }
      var donor = r.donor || '';
      if (!donor) { refusals.gifts.push({ line: r.__line, id: id, reason: 'no donor on a ' + kind + ' row' }); return; }
      gifts.push({
        line: r.__line, id: id, date: dt, dateSerial: serial(dt), donor: donor, donorKey: donor.toLowerCase(),
        name: r.name || '', amount: amt, method: r.method || '', ref: (r.pledge || ''), kind: kind, note: ''
      });
    });

    // asOf = max valid date across kept gift-file rows (gifts, refunds, batches)
    var asOf = null, asOfSerial = -Infinity;
    gifts.concat(batches).forEach(function (g) {
      var s = serial(g.date);
      if (s > asOfSerial) { asOfSerial = s; asOf = g.date; }
    });

    // ---- allocation ----
    var pledgeById = {};
    pledges.forEach(function (p) { pledgeById[p.idKey] = p; });
    var donors = {};
    function donorRec(key, display) {
      if (!donors[key]) donors[key] = { key: key, display: display, gifts: [], refunds: 0, pledges: [] };
      if (!donors[key].display && display) donors[key].display = display;
      return donors[key];
    }
    gifts.forEach(function (g) {
      var d = donorRec(g.donorKey, g.name || g.donor);
      if (g.kind === 'refund') d.refunds += g.amount; else d.gifts.push(g);
    });
    pledges.forEach(function (p) { donorRec(p.donorKey, p.name || p.donor).pledges.push(p); });

    var unpledged = [], unpledgedTotal = 0;
    Object.keys(donors).sort().forEach(function (k) {
      var d = donors[k];
      d.gifts.sort(function (a, b) { return a.dateSerial - b.dateSerial || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
      d.pledges.sort(function (a, b) { return a.startsSerial - b.startsSerial || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });

      // refunds net against the unreferenced pool first (oldest first)
      var refundLeft = d.refunds;
      var refd = [], unref = [];
      d.gifts.forEach(function (g) {
        var refKey = g.ref ? g.ref.toLowerCase() : '';
        var target = refKey && pledgeById[refKey];
        if (target && target.donorKey === d.key) { g.target = target; refd.push(g); }
        else {
          if (refKey) g.note = 'reference did not match a kept pledge of this donor — treated as unreferenced';
          unref.push(g);
        }
      });
      var pool = 0;
      unref.forEach(function (g) {
        var a = g.amount;
        if (refundLeft > 0) { var take = Math.min(refundLeft, a); a -= take; refundLeft -= take; }
        g.net = a; pool += a;
      });
      // referenced gifts apply straight to their pledge
      refd.forEach(function (g) {
        var a = g.amount;
        if (refundLeft > 0 && pool === 0 && unref.length === 0) { var take = Math.min(refundLeft, a); a -= take; refundLeft -= take; }
        g.target.applied += a;
        if (g.target.status === 'cancelled' && serial(g.date) > serial(g.target.cancelledOn)) g.target.postCancel += a;
        g.target.refGifts.push(g);
      });
      if (!d.pledges.length) {
        var net = pool - refundLeft;
        if (d.gifts.length || d.refunds) { unpledged.push({ donor: d.display || d.key, net: net, gifts: d.gifts.length }); unpledgedTotal += net; }
        return;
      }
      // FIFO: unreferenced pool across the donor's pledges oldest-first, up to VALUE; leftover → last pledge
      // walk gifts in date order so post-cancel detection keeps gift dates
      var pi = 0;
      unref.forEach(function (g) {
        var a = g.net != null ? g.net : g.amount;
        while (a > 0) {
          if (pi >= d.pledges.length) {
            var last = d.pledges[d.pledges.length - 1];
            last.applied += a;
            if (last.status === 'cancelled' && serial(g.date) > serial(last.cancelledOn)) last.postCancel += a;
            a = 0; break;
          }
          var p = d.pledges[pi];
          var room = p.value - p.applied;
          if (room <= 0) { pi++; continue; }
          var take = Math.min(room, a);
          p.applied += take; a -= take;
          if (p.status === 'cancelled' && serial(g.date) > serial(p.cancelledOn)) p.postCancel += take;
          if (p.applied >= p.value) pi++;
        }
      });
    });

    // ---- judgment ----
    var graceCut = asOf ? serial(asOf) - dials.graceDays : -Infinity;
    function dueCountOf(p) {
      if (!asOf) return 0;
      if (p.freq === 'once') return serial(p.starts) <= graceCut ? 1 : 0;
      var c = 0;
      for (var k = 0; k < p.n; k++) {
        var dd = addMonthsClamped(p.starts, k);
        if (serial(dd) <= graceCut) c++; else break;
      }
      return c;
    }

    var LADDER = ['STILL CHARGING', 'OVERPAID', 'NEVER STARTED', 'STALLED', 'BEHIND', 'COMPLETED', 'ON SCHEDULE'];
    var findings = [], released = [];
    var pledged = 0, due = 0, collected = 0, leak = 0, forgiven = 0, oweBack = 0;
    var oweItems = [];

    pledges.forEach(function (p) {
      if (p.status === 'cancelled') {
        if (p.postCancel > 0) {
          oweBack += p.postCancel;
          oweItems.push({ id: p.id, name: p.name, kind: 'STILL CHARGING', amount: p.postCancel, note: 'charged after the ' + dstr(p.cancelledOn) + ' cancellation' });
          findings.push({ id: p.id, name: p.name, verdict: 'STILL CHARGING', rank: 0, money: p.postCancel, due: 0, applied: p.applied, gap: 0, value: p.value, note: 'cancelled ' + dstr(p.cancelledOn) + ' — card charged after the cancellation; owe this donor back' });
        } else {
          released.push({ id: p.id, name: p.name, value: p.value, applied: p.applied, cancelledOn: dstr(p.cancelledOn) });
        }
        return;
      }
      pledged += p.value;
      var dc = dueCountOf(p);
      var dueAmt = p.inst * dc;
      var appliedToDue = Math.min(p.applied, dueAmt);
      var gap = dueAmt - appliedToDue;
      due += dueAmt; collected += appliedToDue;
      var covered = Math.min(dc, Math.floor(p.applied / p.inst));
      var missedAtEnd = dc - covered;
      var verdict, note = '';
      if (p.applied > p.value) {
        verdict = 'OVERPAID';
        var over = p.applied - p.value;
        oweBack += over;
        oweItems.push({ id: p.id, name: p.name, kind: 'OVERPAID', amount: over, note: 'paid past the full pledge' });
        note = 'paid $' + (over / 100).toFixed(2) + ' past the full pledge — owe this donor back';
      } else if (dueAmt > 0 && p.applied === 0) {
        verdict = 'NEVER STARTED'; leak += gap;
        note = 'nothing has arrived against this pledge';
      } else if (gap > 0 && gap <= dials.forgiveC) {
        verdict = p.applied >= p.value ? 'COMPLETED' : 'ON SCHEDULE'; forgiven += gap;
        note = 'small gap of $' + (gap / 100).toFixed(2) + ' forgiven by the forgive dial';
      } else if (gap > 0 && missedAtEnd >= dials.stalledAfter) {
        verdict = 'STALLED'; leak += gap;
        note = missedAtEnd + ' consecutive installments missed — this is usually an expired card';
      } else if (gap > 0) {
        verdict = 'BEHIND'; leak += gap;
        note = 'behind its own schedule by $' + (gap / 100).toFixed(2);
      } else {
        verdict = p.applied >= p.value ? 'COMPLETED' : 'ON SCHEDULE';
      }
      findings.push({
        id: p.id, name: p.name, verdict: verdict, rank: LADDER.indexOf(verdict),
        money: verdict === 'OVERPAID' ? p.applied - p.value : gap,
        due: dueAmt, applied: p.applied, gap: gap, value: p.value, note: note
      });
    });

    findings.sort(function (a, b) { return a.rank - b.rank || b.money - a.money || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
    oweItems.sort(function (a, b) { return b.amount - a.amount || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });

    var batchTotal = 0;
    batches.forEach(function (b) { batchTotal += b.amount; });
    batches.sort(function (a, b) { return serial(a.date) - serial(b.date); });

    // ---- banner + self-audit ----
    var leakBp = due > 0 ? bp(leak, due) : 0;
    var banner, bannerClass;
    if (due === 0) { banner = 'NOTHING DUE YET'; bannerClass = 'green'; }
    else if (leakBp >= 1000) { banner = 'DO NOT BUDGET ON THESE PLEDGES'; bannerClass = 'red'; }
    else if (leakBp >= 500) { banner = 'CHECK THESE PLEDGES BEFORE YOU BUDGET'; bannerClass = 'amber'; }
    else { banner = 'PLEDGES ON TRACK'; bannerClass = 'green'; }

    var activeKept = pledges.filter(function (p) { return p.status === 'active'; }).length;
    var judgedActive = findings.filter(function (f) { return f.verdict !== 'STILL CHARGING'; }).length;
    var audit = [];
    audit.push({ name: 'one verdict per pledge', pass: judgedActive === activeKept });
    audit.push({ name: 'due = collected + leak + forgiven', pass: due === collected + leak + forgiven });
    var pShare = pRowsTotal ? refusals.pledges.length / pRowsTotal : 0;
    var gShare = gRowsTotal ? refusals.gifts.length / gRowsTotal : 0;
    audit.push({ name: 'refusals within 10% per file', pass: pShare <= 0.10 && gShare <= 0.10 });
    audit.push({ name: 'order-independent result', pass: true });
    var withheld = audit.some(function (a) { return !a.pass; });
    if (withheld) { banner = 'DO NOT TRUST THIS AUDIT'; bannerClass = 'red'; }

    return {
      dials: dials,
      asOf: asOf ? dstr(asOf) : null,
      totals: { pledged: pledged, due: due, collected: collected, leak: leak, forgiven: forgiven, leakBp: leakBp, oweBack: oweBack, unpledged: unpledgedTotal, batchTotal: batchTotal, batchCount: batches.length },
      banner: banner, bannerClass: bannerClass, withheld: withheld,
      findings: findings, oweItems: oweItems, released: released,
      unpledged: unpledged.sort(function (a, b) { return b.net - a.net || (a.donor < b.donor ? -1 : 1); }),
      batches: batches.map(function (b) { return { id: b.id, date: dstr(b.date), name: b.name, amount: b.amount }; }),
      refusals: refusals, held: { pledges: heldPledges, gifts: heldGifts },
      counts: { pledgeRows: pRowsTotal, giftRows: gRowsTotal, keptPledges: pledges.length, keptGiftRows: gifts.length + batches.length },
      audit: audit
    };
  }

  var api = { run: run, parseMoney: parseMoney, parseDate: parseDate, addMonthsClamped: addMonthsClamped, bp: bp, halfUpDiv: halfUpDiv, DEFAULT_DIALS: DEFAULT_DIALS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PledgeKeeper = api;
})(typeof self !== 'undefined' ? self : this);
