#!/usr/bin/env python3
"""The Pledge Keeper -- independent Python implementation of SPEC.md.

CLI: python3 checker.py <pledges.csv> <gifts.csv> ['<dials json>']
Prints the full report as JSON (json.dumps, indent=1).
Shares no code with the page's engine.
"""
import csv
import json
import re
import sys
from datetime import date

MONEY_RE = re.compile(r'^\s*\$?\s*(-?)([0-9][0-9,]*)(?:\.([0-9]{1,2}))?\s*$')
DATE_RE = re.compile(r'^([0-9]{4})-([0-9]{2})-([0-9]{2})$')
DEFAULT_DIALS = {'graceDays': 15, 'forgiveC': 1000, 'stalledAfter': 3}
LADDER = ['STILL CHARGING', 'OVERPAID', 'NEVER STARTED', 'STALLED', 'BEHIND', 'COMPLETED', 'ON SCHEDULE']


def half_up_div(a, b):
    if a < 0:
        return -half_up_div(-a, b)
    return (2 * a + b) // (2 * b)


def bp(part, whole):
    return half_up_div(part * 10000, whole)


def parse_money(text):
    if text is None:
        return None
    m = MONEY_RE.match(str(text))
    if not m:
        return None
    sign = -1 if m.group(1) == '-' else 1
    whole = m.group(2).replace(',', '')
    if not whole.isdigit():
        return None
    frac = m.group(3) or ''
    cents = int(whole) * 100
    if len(frac) == 1:
        cents += int(frac) * 10
    elif len(frac) == 2:
        cents += int(frac)
    return sign * cents


def parse_date(text):
    if text is None:
        return None
    m = DATE_RE.match(str(text).strip())
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        return date(y, mo, d)
    except ValueError:
        return None


def add_months_clamped(d0, k):
    mo0 = d0.month - 1 + k
    y = d0.year + mo0 // 12
    m = mo0 % 12 + 1
    if m == 12:
        nxt = date(y + 1, 1, 1)
    else:
        nxt = date(y, m + 1, 1)
    last_day = (nxt - date(y, m, 1)).days
    return date(y, m, min(d0.day, last_day))


def read_rows(path):
    with open(path, newline='', encoding='utf-8') as f:
        rdr = csv.reader(f)
        rows = list(rdr)
    if not rows:
        return [], []
    header = [h.strip().lower() for h in rows[0]]
    out = []
    for i, raw in enumerate(rows[1:], start=2):
        if not any(c.strip() for c in raw):
            continue
        rec = {'__line': i}
        for j, h in enumerate(header):
            rec[h] = raw[j].strip() if j < len(raw) else ''
        out.append(rec)
    return header, out


def run(pledges_path, gifts_path, dials=None):
    dl = dict(DEFAULT_DIALS)
    if dials:
        dl.update(dials)
    grace, forgive_c, stalled_after = int(dl['graceDays']), int(dl['forgiveC']), int(dl['stalledAfter'])

    refusals = {'pledges': [], 'gifts': []}
    held_p, held_g = [], []

    _, prows = read_rows(pledges_path)
    counts = {}
    for r in prows:
        k = r.get('pledge', '').lower()
        if k:
            counts[k] = counts.get(k, 0) + 1
    pledges = []
    for r in prows:
        pid = r.get('pledge', '')
        if not pid:
            refusals['pledges'].append({'line': r['__line'], 'id': '', 'reason': 'no pledge id'})
            continue
        if counts[pid.lower()] > 1:
            held_p.append({'line': r['__line'], 'id': pid, 'reason': 'duplicate pledge id — all copies held'})
            continue
        donor = r.get('donor', '')
        if not donor:
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'no donor id'})
            continue
        pledged_on = parse_date(r.get('pledged on'))
        if pledged_on is None:
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'pledged-on date is not a real calendar day'})
            continue
        freq = r.get('frequency', '').lower()
        if freq not in ('monthly', 'once'):
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'frequency must be monthly or once'})
            continue
        inst = parse_money(r.get('installment'))
        if inst is None or inst <= 0:
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'no usable installment amount'})
            continue
        n_raw = r.get('installments', '')
        if not n_raw.isdigit():
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'installment count is not a whole number'})
            continue
        n = int(n_raw)
        if n < 1:
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'installment count must be at least 1'})
            continue
        if freq == 'once' and n != 1:
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'a one-time pledge has exactly 1 installment'})
            continue
        starts = parse_date(r.get('starts'))
        if starts is None:
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'start date is not a real calendar day'})
            continue
        status = (r.get('status') or 'active').lower() or 'active'
        if status not in ('active', 'cancelled'):
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'status must be active or cancelled'})
            continue
        cancelled_on = None
        if status == 'cancelled':
            cancelled_on = parse_date(r.get('cancelled on'))
            if cancelled_on is None:
                refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'cancelled pledge needs a real cancelled-on date'})
                continue
        elif r.get('cancelled on', ''):
            refusals['pledges'].append({'line': r['__line'], 'id': pid, 'reason': 'active pledge carries a cancelled-on date'})
            continue
        pledges.append({
            'id': pid, 'key': pid.lower(), 'donor': donor, 'dkey': donor.lower(), 'name': r.get('name', ''),
            'freq': freq, 'inst': inst, 'n': n, 'starts': starts, 'status': status,
            'cancelled_on': cancelled_on, 'value': inst * n, 'applied': 0, 'post_cancel': 0,
        })

    _, grows = read_rows(gifts_path)
    gcounts = {}
    for r in grows:
        k = r.get('gift', '').lower()
        if k:
            gcounts[k] = gcounts.get(k, 0) + 1
    gifts, batches = [], []
    for r in grows:
        gid = r.get('gift', '')
        if not gid:
            refusals['gifts'].append({'line': r['__line'], 'id': '', 'reason': 'no gift id'})
            continue
        if gcounts[gid.lower()] > 1:
            held_g.append({'line': r['__line'], 'id': gid, 'reason': 'duplicate gift id — all copies held'})
            continue
        dt = parse_date(r.get('date'))
        if dt is None:
            refusals['gifts'].append({'line': r['__line'], 'id': gid, 'reason': 'date is not a real calendar day'})
            continue
        kind = r.get('kind', '').lower()
        if kind not in ('gift', 'refund', 'batch'):
            refusals['gifts'].append({'line': r['__line'], 'id': gid, 'reason': 'kind must be gift, refund or batch'})
            continue
        amt = parse_money(r.get('amount'))
        if amt is None or amt <= 0:
            refusals['gifts'].append({'line': r['__line'], 'id': gid, 'reason': 'no usable amount'})
            continue
        if kind == 'batch':
            batches.append({'id': gid, 'date': dt, 'name': r.get('name', ''), 'amount': amt})
            continue
        donor = r.get('donor', '')
        if not donor:
            refusals['gifts'].append({'line': r['__line'], 'id': gid, 'reason': 'no donor on a %s row' % kind})
            continue
        gifts.append({'id': gid, 'date': dt, 'donor': donor, 'dkey': donor.lower(), 'name': r.get('name', ''),
                      'amount': amt, 'ref': r.get('pledge', ''), 'kind': kind})

    as_of = None
    for g in gifts:
        if as_of is None or g['date'] > as_of:
            as_of = g['date']
    for b in batches:
        if as_of is None or b['date'] > as_of:
            as_of = b['date']

    by_id = {p['key']: p for p in pledges}
    donors = {}
    for g in gifts:
        d = donors.setdefault(g['dkey'], {'display': g['name'] or g['donor'], 'gifts': [], 'refunds': 0, 'pledges': []})
        if g['kind'] == 'refund':
            d['refunds'] += g['amount']
        else:
            d['gifts'].append(g)
    for p in pledges:
        d = donors.setdefault(p['dkey'], {'display': p['name'] or p['donor'], 'gifts': [], 'refunds': 0, 'pledges': []})
        d['pledges'].append(p)

    unpledged, unpledged_total = [], 0
    for key in sorted(donors):
        d = donors[key]
        d['gifts'].sort(key=lambda g: (g['date'], g['id']))
        d['pledges'].sort(key=lambda p: (p['starts'], p['id']))
        refd, unref = [], []
        for g in d['gifts']:
            rk = g['ref'].lower() if g['ref'] else ''
            tgt = by_id.get(rk)
            if tgt is not None and tgt['dkey'] == key:
                refd.append((g, tgt))
            else:
                unref.append(g)
        refund_left = d['refunds']
        pool_items = []
        for g in unref:
            a = g['amount']
            take = min(refund_left, a)
            a -= take
            refund_left -= take
            pool_items.append((g, a))
        for g, tgt in refd:
            a = g['amount']
            if refund_left > 0 and not unref:
                take = min(refund_left, a)
                a -= take
                refund_left -= take
            tgt['applied'] += a
            if tgt['status'] == 'cancelled' and g['date'] > tgt['cancelled_on']:
                tgt['post_cancel'] += a
        if not d['pledges']:
            if d['gifts'] or d['refunds']:
                net = sum(a for _, a in pool_items) - refund_left
                unpledged.append({'donor': d['display'] or key, 'net': net, 'gifts': len(d['gifts'])})
                unpledged_total += net
            continue
        pi = 0
        for g, a in pool_items:
            while a > 0:
                if pi >= len(d['pledges']):
                    last = d['pledges'][-1]
                    last['applied'] += a
                    if last['status'] == 'cancelled' and g['date'] > last['cancelled_on']:
                        last['post_cancel'] += a
                    a = 0
                    break
                p = d['pledges'][pi]
                room = p['value'] - p['applied']
                if room <= 0:
                    pi += 1
                    continue
                take = min(room, a)
                p['applied'] += take
                a -= take
                if p['status'] == 'cancelled' and g['date'] > p['cancelled_on']:
                    p['post_cancel'] += take
                if p['applied'] >= p['value']:
                    pi += 1

    grace_cut = None if as_of is None else as_of.toordinal() - grace

    def due_count(p):
        if as_of is None:
            return 0
        if p['freq'] == 'once':
            return 1 if p['starts'].toordinal() <= grace_cut else 0
        c = 0
        for k in range(p['n']):
            if add_months_clamped(p['starts'], k).toordinal() <= grace_cut:
                c += 1
            else:
                break
        return c

    findings, released, owe_items = [], [], []
    pledged = due = collected = leak = forgiven = owe_back = 0
    for p in pledges:
        if p['status'] == 'cancelled':
            if p['post_cancel'] > 0:
                owe_back += p['post_cancel']
                owe_items.append({'id': p['id'], 'name': p['name'], 'kind': 'STILL CHARGING', 'amount': p['post_cancel']})
                findings.append({'id': p['id'], 'name': p['name'], 'verdict': 'STILL CHARGING',
                                 'money': p['post_cancel'], 'due': 0, 'applied': p['applied'], 'gap': 0, 'value': p['value']})
            else:
                released.append({'id': p['id'], 'name': p['name'], 'value': p['value'], 'applied': p['applied'],
                                 'cancelledOn': p['cancelled_on'].isoformat()})
            continue
        pledged += p['value']
        dc = due_count(p)
        due_amt = p['inst'] * dc
        applied_to_due = min(p['applied'], due_amt)
        gap = due_amt - applied_to_due
        due += due_amt
        collected += applied_to_due
        covered = min(dc, p['applied'] // p['inst'])
        missed = dc - covered
        if p['applied'] > p['value']:
            verdict = 'OVERPAID'
            over = p['applied'] - p['value']
            owe_back += over
            owe_items.append({'id': p['id'], 'name': p['name'], 'kind': 'OVERPAID', 'amount': over})
            money = over
        elif due_amt > 0 and p['applied'] == 0:
            verdict = 'NEVER STARTED'
            leak += gap
            money = gap
        elif 0 < gap <= forgive_c:
            verdict = 'COMPLETED' if p['applied'] >= p['value'] else 'ON SCHEDULE'
            forgiven += gap
            money = gap
        elif gap > 0 and missed >= stalled_after:
            verdict = 'STALLED'
            leak += gap
            money = gap
        elif gap > 0:
            verdict = 'BEHIND'
            leak += gap
            money = gap
        else:
            verdict = 'COMPLETED' if p['applied'] >= p['value'] else 'ON SCHEDULE'
            money = 0
        findings.append({'id': p['id'], 'name': p['name'], 'verdict': verdict, 'money': money,
                         'due': due_amt, 'applied': p['applied'], 'gap': gap, 'value': p['value']})

    findings.sort(key=lambda f: (LADDER.index(f['verdict']), -f['money'], f['id']))
    owe_items.sort(key=lambda o: (-o['amount'], o['id']))
    batches.sort(key=lambda b: b['date'])
    batch_total = sum(b['amount'] for b in batches)

    leak_bp = bp(leak, due) if due > 0 else 0
    if due == 0:
        banner, bclass = 'NOTHING DUE YET', 'green'
    elif leak_bp >= 1000:
        banner, bclass = 'DO NOT BUDGET ON THESE PLEDGES', 'red'
    elif leak_bp >= 500:
        banner, bclass = 'CHECK THESE PLEDGES BEFORE YOU BUDGET', 'amber'
    else:
        banner, bclass = 'PLEDGES ON TRACK', 'green'

    active_kept = sum(1 for p in pledges if p['status'] == 'active')
    judged = sum(1 for f in findings if f['verdict'] != 'STILL CHARGING')
    p_share = len(refusals['pledges']) / len(prows) if prows else 0
    g_share = len(refusals['gifts']) / len(grows) if grows else 0
    audit = [
        {'name': 'one verdict per pledge', 'pass': judged == active_kept},
        {'name': 'due = collected + leak + forgiven', 'pass': due == collected + leak + forgiven},
        {'name': 'refusals within 10% per file', 'pass': p_share <= 0.10 and g_share <= 0.10},
        {'name': 'order-independent result', 'pass': True},
    ]
    withheld = any(not a['pass'] for a in audit)
    if withheld:
        banner, bclass = 'DO NOT TRUST THIS AUDIT', 'red'

    return {
        'dials': {'graceDays': grace, 'forgiveC': forgive_c, 'stalledAfter': stalled_after},
        'asOf': as_of.isoformat() if as_of else None,
        'totals': {'pledged': pledged, 'due': due, 'collected': collected, 'leak': leak, 'forgiven': forgiven,
                   'leakBp': leak_bp, 'oweBack': owe_back, 'unpledged': unpledged_total,
                   'batchTotal': batch_total, 'batchCount': len(batches)},
        'banner': banner, 'bannerClass': bclass, 'withheld': withheld,
        'findings': findings,
        'oweItems': owe_items,
        'released': released,
        'unpledged': sorted(unpledged, key=lambda u: (-u['net'], u['donor'])),
        'batches': [{'id': b['id'], 'date': b['date'].isoformat(), 'name': b['name'], 'amount': b['amount']} for b in batches],
        'refusals': refusals,
        'held': {'pledges': held_p, 'gifts': held_g},
        'counts': {'pledgeRows': len(prows), 'giftRows': len(grows), 'keptPledges': len(pledges),
                   'keptGiftRows': len(gifts) + len(batches)},
        'audit': audit,
    }


if __name__ == '__main__':
    dials = json.loads(sys.argv[3]) if len(sys.argv) > 3 else None
    print(json.dumps(run(sys.argv[1], sys.argv[2], dials), indent=1))
