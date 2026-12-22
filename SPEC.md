# EP58 — The Pledge Keeper — SPEC (frozen before any implementation; tie-breaks live HERE)

A single-file offline web tool for a small nonprofit. Paste (1) your pledge list — who promised
what, on what schedule — and (2) the gifts export from your payment processor. The tool judges
every pledge against its own schedule: still charging a donor who cancelled, overpaid, never
started, stalled, behind, or on schedule — and it refuses to count the processor's weekly batch
deposits as generosity. It changes nothing and sends nothing.

## Inputs (two CSV files; header row required; header names case-insensitive, trimmed)

### pledges.csv — columns: Pledge, Donor, Name, Pledged On, Frequency, Installment, Installments, Starts, Status, Cancelled On
- `Pledge`: pledge id, non-empty after trim. **Duplicate pledge ids (compared case-folded after
  trim) refuse ALL copies** — every row with that id goes to HELD, none is kept.
- `Donor`: donor id, non-empty after trim; join key = trimmed, case-folded.
- `Name`: display text, trimmed.
- `Pledged On`: strict `YYYY-MM-DD`, and it must be a REAL calendar date (2026-02-30 is refused;
  leap years per the Gregorian rules). Unreadable or unreal → the row is refused.
- `Frequency`: `monthly` or `once`, case-insensitive, trimmed. Anything else → refused.
- `Installment`: money ≥ $0.01. Money format everywhere: optional `$`, thousands commas allowed,
  up to 2 decimals (`^\s*\$?\s*(-?)([0-9][0-9,]*)(?:\.([0-9]{1,2}))?\s*$`). Stored INTEGER CENTS.
  Unreadable, missing, zero or negative → refused.
- `Installments`: positive integer (digits only after trim). For `once` it must be exactly 1
  (anything else → refused). Unreadable → refused.
- `Starts`: strict real `YYYY-MM-DD` as above; bad → refused. First installment lands on Starts.
- `Status`: `active` or `cancelled`, case-insensitive; **blank = active**; anything else → refused.
- `Cancelled On`: required strict real date when Status is cancelled; must be blank when active
  (a non-blank value on an active row → refused). A cancelled row with a bad date → refused.
- Pledge VALUE = Installment × Installments (integer cents).

### gifts.csv — columns: Gift, Date, Donor, Name, Amount, Method, Pledge, Kind
- `Gift`: gift id, non-empty. **Duplicate gift ids (case-folded) refuse ALL copies** → HELD.
- `Date`: strict real `YYYY-MM-DD`; bad → refused.
- `Kind`: `gift`, `refund` or `batch`, case-insensitive; anything else (including blank) → refused.
- `Amount`: money ≥ $0.01 per the format above (refund amounts are POSITIVE; the kind column is
  what separates money in from money out). Unreadable, zero or negative → refused.
- `Donor`: required non-empty for `gift` and `refund`; ignored for `batch`.
- `Name`: display text. `Method`: free text. `Pledge`: optional pledge reference.
- **`batch` rows are PARKED LOUD**: listed with count and total, NEVER added to any money total —
  a batch restates card gifts already present in the file.

## Money & arithmetic (both implementations, exactly)
- All money in INTEGER CENTS. `halfUpDiv(a, b) = floor((2a + b) / (2b))` for a ≥ 0, b > 0.
- Percent displays in BASIS POINTS via integers: `bp(part, whole) = halfUpDiv(part * 10000, whole)`.
- Months step day-clamped: installment k (1-based) of a monthly pledge lands on
  `addMonthsClamped(Starts, k − 1)` — the same day-of-month, clamped to the target month's last
  day (Jan 31 → Feb 28/29). A `once` pledge has exactly one installment, on Starts.
- `asOf` = the maximum VALID `Date` across kept gift-file rows (gifts, refunds and parked batches
  all count; held and refused rows contribute nothing).

## Dials (settings; every position must visibly move the output on the sample)
1. `graceDays`: 0 | 15 | 30 (default 15). An installment is DUE when
   `dueDate ≤ asOf − graceDays` (calendar days). Grace 0 counts an installment the day it lands.
2. `forgiveC`: $0 | $10 | $25 in cents (default 1000). A pledge whose gap satisfies
   `0 < gap ≤ forgiveC` is forgiven: counted and totaled as FORGIVEN, never in the leak.
3. `stalledAfter`: 2 | 3 | 5 (default 3). A pledge with that many (or more) consecutive missed
   installments at the end of its due schedule is STALLED rather than BEHIND.

## Allocation (per donor; deterministic, order-independent)
1. Refunds net first: the donor's refund total subtracts from the donor's unreferenced gift pool
   (oldest gifts first). A donor whose refunds exceed gifts is listed on the unpledged shelf with
   the negative noted.
2. Referenced gifts: a gift whose `Pledge` matches a KEPT pledge id (case-folded) of the SAME
   donor applies to that pledge. A reference to an unknown pledge, a held/refused pledge, or
   another donor's pledge is treated as unreferenced (with a note).
3. Unreferenced pool: applies to the donor's kept pledges oldest-first (by Starts, then pledge id,
   both ascending), each pledge up to its VALUE; leftover after every pledge is full attaches to
   the LAST pledge by that order as overpayment.
4. A donor with no kept pledge → the UNPLEDGED shelf (net total, listed by donor).

## Per-pledge judgment (active pledges)
- `dueCount` = installments with dueDate ≤ asOf − graceDays (cancelled: see below). For `once`,
  dueCount is 0 or 1. `dueAmt = Installment × dueCount`.
- `applied` = allocated money (referenced + FIFO), capped nowhere during allocation; for
  judgment, `appliedToDue = min(applied, dueAmt)`.
- `gap = dueAmt − appliedToDue`.
- `coveredCount = floor(applied / Installment)` (capped at dueCount);
  `missedAtEnd = dueCount − coveredCount`.
- VERDICT LADDER (one verdict per kept pledge, worst first):
  1. **STILL CHARGING** — cancelled pledge with any allocated gift dated AFTER `Cancelled On`;
     the post-cancel sum goes to the OWED-BACK shelf (never the leak).
  2. **OVERPAID** — `applied > VALUE`; the excess goes to the OWED-BACK shelf.
  3. **NEVER STARTED** — `dueAmt > 0` and `applied = 0`; gap = dueAmt.
  4. **STALLED** — gap > forgiveC and `missedAtEnd ≥ stalledAfter`.
  5. **BEHIND** — gap > forgiveC otherwise.
  6. **ON SCHEDULE / COMPLETED** — gap = 0, or 0 < gap ≤ forgiveC (FORGIVEN, noted and totaled).
     COMPLETED when `applied ≥ VALUE`, else ON SCHEDULE.
- Cancelled pledges contribute NOTHING to pledged/due/collected/leak. A cancelled pledge with no
  post-cancel charge is RELEASED (listed on the released shelf with its pre-cancel history).
  Pre-cancel gifts on a cancelled pledge are acknowledged on the shelf, never judged.

## Headline totals
- `pledged` = Σ VALUE over kept ACTIVE pledges.
- `due` = Σ dueAmt over kept active pledges.
- `collected` = Σ appliedToDue over kept active pledges.
- `forgiven` = Σ forgiven gaps. `leak` = Σ unforgiven gaps.
- CONSERVATION (self-audit, to the cent): `due = collected + leak + forgiven`.
- OWED-BACK shelf = Σ post-cancel charges + Σ overpayments (money the org owes donors).
- UNPLEDGED shelf = Σ net gifts from donors with no kept pledge.
- BATCHES PARKED = Σ batch amounts (count + total; never in any other number).

## Banner
`leakBp = bp(leak, due)` (due > 0): **≥ 1000 bp (10.0%) → RED "DO NOT BUDGET ON THESE PLEDGES"**;
≥ 500 bp (5.0%) → AMBER "CHECK THESE PLEDGES BEFORE YOU BUDGET"; else GREEN "PLEDGES ON TRACK".
due = 0 → GREEN "NOTHING DUE YET".

## Self-audit (shown as chips; ANY failure → findings WITHHELD)
1. One verdict per kept active pledge; every kept pledge judged exactly once.
2. `due = collected + leak + forgiven` to the cent.
3. Refusals ≤ 10% of rows per file (held and parked rows are NOT refusals and never counted).
4. Deterministic output: results identical under any input row order (sorted internally by
   ladder rank, then gap descending, then pledge id).
When withheld: the banner reads **DO NOT TRUST THIS AUDIT**, every finding is suppressed, and the
refusal list is the only thing shown.

## Output ordering
Findings worst-first: ladder rank, then money at stake descending, then pledge id ascending.
The owed-back shelf: amount descending, then pledge id. Batches in date order.
Refusals listed by file + line number + reason. Held and parked listed with totals.
