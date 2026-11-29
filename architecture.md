# Part 2 target architecture

Current design for Peakfuel's brand-manager pipeline against QuickShelf, per the brief's 5 pieces. Reflects the advisor-reviewed revisions in `decision.md` §6 — not yet implemented.

## Design constraints that shaped every piece

- Full backfill grid: 12 tracked keywords × 12 stores × 14 days × up to 3 pages ≈ 6,000 requests, ~8 minutes at the server's rate limit (12 req/s, burst 12).
- Confirmed real failure modes (see `knowledgebase.md` for evidence): `429` + `Retry-After`; unseeded-random `500`; unseeded-random "soft failure" (`200`, `results: []`, **no `total` key** — looks like case below but isn't); deterministic `502` on `day=2026-11-09` + 5 named stores + `page>1`; a slow store (`S10`, 30% chance of an 8s stall); a store alias (`S07`→`S03`, identical lat/lng); a scripted sponsored-brand push (Brawn, Bengaluru, two keywords, from `2026-11-11`); a scripted hero-product stockout (Peakfuel's `P001`, two stores, from `2026-11-11`); a legitimate empty result (`matcha powder` × Pune).
- `BACKGROUND.md:28`: "A number they can't trust is worse than no number. If something wasn't measured, say so. Never show it as zero." This is the single governing rule for pieces 2 and 3.
- Project's own global coding standards (YAGNI, Simple First, Fail Fast) — no infra beyond what ~6,000 requests over 14 days actually needs.

## 1. Crawler

- Plain HTTP client (no browser — QuickShelf has no rendering, no bot detection, unlike Part 1's target).
- **Job dispatch via BullMQ/Redis** (decision.md §16, user's override of decision 6's original "no Redis" call) — distributes `(store, keyword, day, page)` jobs to workers and handles per-job retry/backoff. One shared token-bucket rate limiter (12/s, burst 12) across however many concurrent workers run (4-6 in a simple pool — enough to use the limiter without starving it).
- **Resumability does not depend on BullMQ or Redis persistence.** Before anything is enqueued, on every run — first time or the hundredth restart — `getSkipSet()` is recomputed fresh from the SQLite capture store (below), and only the remaining work is enqueued. If Redis loses its queue state on a crash, the next run re-derives what's left from SQLite and re-enqueues it; nothing is lost because nothing was ever the sole record of what's done. BullMQ is a dispatch layer on top of this guarantee, not a replacement for it.
- Per-failure-class handling, not a uniform retry count — implemented as a pure `classifyOutcome()` function (see below), not scattered inline conditionals:
  - `429` → wait for the `Retry-After` header; never written to the capture table as an attempt at all, just requeued.
  - `500`, soft-failure (`200` + missing `total`), slow-store timeout → `retry` (chaos is unseeded per-request; a retry usually succeeds).
  - `502` on the exact `day=2026-11-09` + bad-store + `page>1` combination → `dead` (maps to `status='dead'`); written once with that reason, never reattempted. The same `502` with `page=1` is **not** this case (the rule requires `page>1`) and falls through to ordinary `retry` — the boundary is tested explicitly, not assumed.
  - `400` → fail fast, no retry.
- **Retry cap for `retry`-classified outcomes: 3 attempts per cell, within the current run only.** The count lives only in the worker's loop state while it's processing that one cell — it is not persisted, and does not carry across a restart. On each attempt: fetch → if it fails, run `classifyOutcome()` on the result; if `retry` and `attempts < 3`, try again immediately (the shared rate limiter already paces requests, and the chaos is unseeded per-attempt, so there's no reason to add exponential backoff on top of it); if `retry` and `attempts === 3`, stop and write `status='failed'` with `failure_reason` recording the last error (e.g. `retries_exhausted:500`). Because that write is `status='failed'`, not `'dead'`, `getSkipSet()` does not skip it — the next restart gives it a fresh budget of 3 attempts, same as any other transient failure. The client-side request timeout itself is set above 8s (the slow-store's worst case), so `S10`'s delay is tolerated as a slow success rather than spuriously counted as a `retry` attempt most of the time.
- **`failure_reason` is always a fixed `category:detail` string, never a bare error message** — e.g. `502:bad_day_502`, `500:retries_exhausted`, `200:soft_failure_missing_total`, `429:rate_limited`. The category prefix is what `getSkipSet()` and any later reporting key off; the detail half is for a human reading the row. This is what makes "what failed and how" answerable directly from one column, in both the live run and the stored table afterward, rather than needing to go dig through raw response bodies to find out.
- **Console output mirrors Part 1's `crawl-log.txt` precedent** — one line per cell as it resolves, in the same spirit as `crawler.ts`'s existing per-keyword log line: `[S01/protein bar/2026-11-09/p2] FAILED after 3 attempts: 500:retries_exhausted` for a failure, `[S01/protein bar/2026-11-05/p1] OK: 8 results` for a success, `[S04/protein bar/2026-11-11/p1] DEAD: 502:bad_day_502, not retrying` for a permanent one. A completed run's full stdout, saved to a log file the same way `SS/crawl-log.txt` already is for Part 1, gives a readable trace of every cell's outcome without needing to query the database to see what happened.
- **After retries are exhausted on a cell, two separate things happen, not one:**
  - **The page shows the last known good value for that cell, not a blank or a zero.** This isn't new machinery — it's piece 3's existing confidence-meter mechanism (below), which computes staleness at render time directly off Tier B's own day-keyed rows (decision.md §11's fix), not off any timestamp. The crawler's job here is just to make sure that write happens correctly: `status='failed'` (not `'dead'` — it's still expected to resolve itself), and the coverage table's per-cell consecutive-failure counter increments. Nothing extra to build in the crawler for this half.
  - **An admin alert gets written** — a plain `alerts` table (or an `alerts.log` file, same idea): one row per retries-exhausted event, holding `(store_id, keyword, day, page, failure_reason, consecutive_failures, alerted_at)`. This is deliberately a local, inspectable record — not a live Slack/webhook call — because a webhook can't be verified by someone just running this repo, and the per-component review earlier flagged exactly that problem with the original alerting design. `consecutive_failures` (carried over from the coverage table) is what lets a human tell routine, self-resolving noise (count resets to 0 the next time that cell succeeds) apart from a cell that's genuinely stuck (count keeps climbing run over run) — a real production version would wire this table to an actual Slack/PagerDuty call, which belongs in the README as "what you'd change to run this at real scale," not in the local deliverable itself.

### Resumability mechanism (brief requirement: "if we stop it halfway and start it again, it must carry on")

The design: break the crawl into one independently identifiable unit per `(store, keyword, day, page)`, and let a durable table — not the running process's memory — be the sole source of truth for what's already done. The crawler never remembers its own progress across a restart; it re-derives it fresh every time it starts.

**Storage**: a single SQLite file (`captures.db`, via Node's built-in `node:sqlite` — no extra dependency, confirmed available on the installed Node version; matches the actual ~6,000-request scale, no server needed):

```sql
CREATE TABLE captures (
  store_id TEXT NOT NULL,
  keyword TEXT NOT NULL,
  day TEXT NOT NULL,
  page INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('success','dead','failed')),
  http_status INTEGER,
  failure_reason TEXT,
  has_next BOOLEAN,
  total INTEGER,
  raw_response TEXT,
  captured_at TEXT NOT NULL,
  PRIMARY KEY (store_id, keyword, day, page)
);
```

The primary key is the natural key — a repeated write for an already-successful cell is an `INSERT OR IGNORE`, so correctness is structural, not a matter of careful bookkeeping elsewhere in the code.

**Startup sequence, identical on every run — first time or the hundredth restart:**
1. Open (or create) `captures.db`.
2. Query `getSkipSet()` — `WHERE status IN ('success','dead')`. Both get skipped; a row written as `status='failed'` (transient, retries exhausted this run) does not match, so it's picked up again next run. The three-way split exists specifically so this query never has to pattern-match `failure_reason` strings to tell permanent apart from transient — `classifyOutcome()` already knows which is which at write time, so the status column just records that directly.
3. Enumerate the full theoretical grid fresh (cheap — nested loops over fixed lists; never persisted as "the plan," since recomputing it is trivial and avoids a second source of truth).
4. Filter the grid against the skip set — anything already covered is removed before any network call is even considered. What's left is this run's live work queue.

**The commit boundary is what makes a kill mid-flight safe.** Fetch → parse → validate, entirely in memory. Only once that succeeds does a single `INSERT` happen, committed atomically by SQLite. If the process dies before that `INSERT`, nothing was written — the cell looks exactly like one that was never attempted, and gets fetched completely fresh on the next run. There is no meaningful "half-received" state to resume *inside* one cell — it's one small JSON response (a few KB), fetched in a single round trip — so resumability deliberately operates at the cell boundary, not inside a request.

**Pagination grows the queue live, rather than being planned upfront.** Page 1 is enumerated for every `(store, keyword, day)`; whenever a page's response reports `has_next: true` (and the page count hasn't hit the API's own 3-page ceiling), that triple's next page is pushed onto the same queue right then — discovered as results come in, not precomputed.

**Three small modules, split so the actual decision logic is pure and easy to test — only the storage layer touches a real file:**
- `work-queue.ts` — `buildWorkQueue(fullGrid, doneKeys)`, pure, no I/O.
- `failure-classifier.ts` — `classifyOutcome({httpStatus, day, storeId, page, isSoftFailure})`, pure, no I/O — implements the per-failure-class rules above; `isSoftFailure` is computed upstream by the parser (checking for the missing `total` key), not re-detected here.
- `retry-policy.ts` — `shouldRetry(outcome, attemptsSoFar)`, pure, no I/O — just `outcome === 'retry' && attemptsSoFar < 3`, pulled out on its own so the cap (currently 3) is one named, tested constant rather than a number buried in the worker loop.
- `capture-store.ts` — the only module touching `node:sqlite`; owns `getSkipSet()` and the atomic write.

**TDD test list for these four (approved, not yet implemented):** for `buildWorkQueue` — empty/full/partial done-set behavior, and tolerance of a stale done-key that doesn't match anything in the current grid; for `classifyOutcome` — the `429`, the exact `502` bad-day/bad-store/`page>1` boundary (and the `page=1` non-match case specifically), `500`, and soft-failure-via-missing-`total`; for `shouldRetry` — `true` below the cap, `false` at exactly the cap, and `false` for a non-`retry` outcome (`dead` or the `429` requeue case) regardless of attempt count; for `capture-store.ts` — idempotent double-write of the same success key, and correct separation of `success`/`dead`/`failed` in `getSkipSet()`.

## 2. Storage

**Two explicit tiers** (user decision, see `decision.md` §11):
- **Tier A — capture store.** Every raw fetch, as-is, keyed `(store, keyword, day, page, captured_at)`. Nothing here is trusted yet; this is the staging layer.
- **Tier B — verified store.** Only data that has passed every check in piece 3 (page-level quality gate, item-level anomaly check, batch-level anomaly check) gets promoted here. This is the only thing the page (piece 4) and ask-box (piece 5) ever read from.
- A parallel coverage table tracks, per cell, a running count of consecutive failures since its last success — this is what feeds piece 1's alert mechanism (routine, self-resolving noise vs. a cell genuinely stuck). It is **not** what the confidence meter reads from: the meter's staleness math (piece 3) is computed at render time directly off Tier B's own day-keyed rows (display day vs. the substituted row's source day), not off any timestamp stored here. Splitting these two apart matters because they answer different questions — "is this cell stuck across runs" (this table) vs. "how stale is what's on screen right now" (a Tier B query) — and conflating them was the source of the earlier staleness-clock bug.

## 3. Checks

Four separate things, deliberately not merged into one:

- **Page-level quality gate (blocks promotion to Tier B):** missing `total`, `has_next` disagreeing with `page * 8 < total`, non-contiguous `position` values, disagreement between a page's declared `total` and the count actually assembled across pages.
- **Item-Level Anomaly Check — historical comparison** (user's own research, see `decision.md` §11): per `(store, product)`, flag a newly captured price as anomalous if it deviates too far (z-score beyond a chosen threshold) from that product's own rolling price history. Two drawbacks to build around, not around later:
  - **The "Zero Bounce" trap**: a flat price history (e.g. `[500, 500, 500, 500]`) gives `stdDev = 0`; a z-score then divides by zero → `Infinity`/`NaN`. Mitigation: special-case `stdDev === 0` and fall back to a plain percentage-change threshold instead of the z-score.
  - **History poisoning, revised (decision.md §22/§24):** the original rule above ("only append after confirmed not anomalous") turned out to have its own failure mode on real data — history that only ever contains values the z-score check itself approved narrows over time, eventually flagging genuinely normal prices as anomalous (measured at 43.2% of real pages on this mock before the fix). **What's actually built:** a price enters history once it passes a separate, history-free validity gate (`isPriceOutOfMrpBounds`: `0 < price ≤ mrp`) — never gated on the z-score check's own opinion of it. The rule's *purpose* is unchanged (never let garbage poison the rolling average); its *mechanism* changed (garbage = structurally invalid, not statistically surprising). The z-score check itself only activates once a product has ≥8 prior observations, and still blocks promotion when it fires (measured residual: 7.93% of real pages, still 100% false positives by construction on this mock, since no real corruption exists for it to catch) — the user's deliberate choice (`decision.md` §22, "both, layered") to keep a real anomaly signal rather than demote it to non-blocking.
- **Batch-Level Anomaly Check — preventing mass corruption** (user's own research, see `decision.md` §11): look at a whole batch/page/day together, not one item — flag when an implausibly large share of items shift at once (mass zero-pricing, mass OOS, mass missing), which usually signals a parsing/schema break rather than real market movement. Drawback: a threshold set too loose collides directly with the item below it — a real, correlated business event (the Brawn sponsored push, decision 6) must never get blocked, so this check has to be scoped to statistically implausible mass shifts specifically, not any broad co-movement.
- **Business-change detection (never blocks promotion):** a sponsored-brand takeover (e.g., Brawn's push), a stockout on Peakfuel's own tracked product. These are exactly what the brand page exists to surface — flagging them as "anomalies" to quarantine would hide the product's whole purpose.
  - **`composition-anomaly.ts`** (user proposal, decision.md §15): sponsored-slot share per brand for a `(keyword, city)` vs its own rolling baseline — a sharp jump flags *which* brand gained share, answering `BACKGROUND.md`'s "who took my slots" directly, rather than just noting a push happened.
  - **Stock-flip tracking** (decision.md §15): QuickShelf only ever exposes `in_stock: true/false` — no quantity field exists anywhere in this API (`quickshelf_mock.py:95`, `QUICKSHELF_API.md:35`). Every `(store, product)` transition between `true` and `false` across scrapes is surfaced as an event — this generalizes the existing hero-stockout scenario instead of special-casing it.
- **Drift/staleness detector — production-only** (decision.md §15): a pure function comparing two scrape snapshots at different real times, flagging "nothing moved when it plausibly should have." Unit-tested with hand-authored fixtures; never exercised live against `quickshelf_mock.py`, because `serp()`'s seed (`SEED + store + keyword + day`) has no clock in it — the mock has no intra-day drift to detect. This is the README's answer to "what changes to run this at 40 stores × 150 keywords × 4 times a day," not code this mock ever triggers.
- **Stock-velocity-on-quantity — README-only, not buildable here:** a depletion-rate check (e.g. "3x faster than baseline") needs a real unit-count field QuickShelf doesn't have. Documented as what gets added if a real platform exposes one.
- **Unified fetch-error / check-rejection path** (decision.md §15): a page fails to reach Tier B either because the fetch itself errored, or because a check above rejected an otherwise-successful fetch (including the drift detector, in production). Both have the same downstream effect — no promoted row for that page today — the only difference is what's recorded in the reason field (extends the `category:detail` pattern from piece 1, e.g. `rejected:drift_suspected`).
- **Last Known Good + confidence meter, at page granularity** (user decision, `decision.md` §10, rebased to hours in §11, resolved to page-level in §14). The page must never come back empty for a cell; a blank slot reads the same as a zero to a reader with "30 seconds" (`BACKGROUND.md`). Rule, applied **per `(store, keyword, page)`**, not per cell:
  - Fresh real capture for that page today → confidence `100`, labeled "Live."
  - No fresh row today → show the most recent prior day's successful row for that exact `(store, keyword, page)`, labeled with that day's real date, with `confidence = max(0, 100 − 2 × hours_since_last_real_capture)`, where `hours_since_last_real_capture = 24 × (display_day − source_day)` computed from the two days' own date keys — **never from `captured_at` wall-clock timestamps** (decision.md §11's fix). The mock's whole 14-day backfill runs in ~8 minutes, so wall-clock gaps between any two days are seconds, not hours; the day-gap derivation is what makes this correct on a single-run backfill, and it reduces to the same thing wall-clock would give once the crawl cadence is genuinely sub-daily in production.
  - **Hard cutoff**: once confidence reaches `0` (≈50h stale, i.e. a 3+ day-gap on this mock), or no real capture has ever existed for that page, stop showing a number — switch to an explicit "not yet measured" state instead. Past that point a number misleads rather than estimates.
  - Staleness age always derives from the day-gap between the displayed day and the source day of the substituted row, read directly off Tier B — never by chaining off a previous fallback display, and never off a wall-clock timestamp.
  - **Cell-level summary** (for any rollup/trend view that can't render a per-page breakdown): one confidence number per cell = the **minimum** across its pages — never an average, which would understate the worst page's staleness. A separate boolean **"mixed" flag** is true when a cell's pages don't all share the same confidence, signaling "open this cell, it's not uniform." Opening a specific cell always shows the full per-page breakdown with real dates.
  - This still satisfies `BACKGROUND.md:28` ("if something wasn't measured, say so") — the confidence label *is* the "saying so"; the number is never presented as if it were a fresh measurement.
- Store dedup: `S07` and `S03` share identical lat/lng in `/v1/stores` — treated as the same physical store for any cross-store rollup, not two.

## 4. The page

- One page, read each morning, answering `BACKGROUND.md`'s stated questions directly: visibility trend day over day, where ground was lost (which keyword/store), whether a drop is competitor/ads/stock-driven, anything out of stock that shouldn't be.
- Separates owned (organic) vs. rented (sponsored) visibility explicitly — never a single combined number (per `BACKGROUND.md`).
- Every number distinguishes "measured and zero" from "not measured" — surfacing the coverage table from piece 2/3, not hiding it.
- Any rollup/trend view shows each cell's min-confidence number plus its "mixed" flag (piece 3); opening one specific cell always shows the full per-page breakdown with real dates behind it.

## 5. Ask-box

- Plain-English Q&A over the stored, checked data (not raw unchecked captures) — answers should be traceable back to specific rows, so "how do you know this answer is right" has a concrete, inspectable path.
- Model key read from an environment variable (brief requirement, so it can be run with a different key).

## Explicitly dropped, and why

| Dropped | Why |
|---|---|
| Playwright for QuickShelf | No rendering or bot detection on this target — a plain HTTP client suffices. |
| ~~Redis + BullMQ~~ | Reinstated for the crawler's job dispatch only, decision.md §16 (user's call) — the original volume argument (~6,000 requests over 14 days doesn't need a distributed queue) still holds on its own merits, but resumability itself still rests on the SQLite capture store, not on this. |
| Postgres staging→production swap | Same volume argument; a plain table with a quality gate before promotion does the same job. Unaffected by §16 — BullMQ never stores capture content. |
| Global circuit breaker | The bad-day scenario concentrates ~120 deterministic 502s on 5 specific stores in one day; a global breaker would also block unrelated healthy stores. Classified retry already covers this. |
| Combined anomaly+quality gate | Would quarantine the real business signals (push, stockout) the page exists to show. |
