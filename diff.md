# Diff: prior unfairIQ prototype vs this Netr take-home

Prior repo: `C:\Users\91870\Downloads\unfairiq-collection-pipeline-mvp` — built for a
different, unrelated 3-month contract application (unfairIQ, reports to Anant Pawar).
This file compares that project against Netr's Founding Engineer take-home
(`brief.md`, `BACKGROUND.md`, `QUICKSHELF_API.md`, `quickshelf_mock.py` in this folder).

## 1. What kind of thing it is

| | unfairIQ prototype | Netr take-home |
|---|---|---|
| Context | Contract application test task, 1-day task promised after a call | Job application take-home, 4-day deadline, no call yet |
| Who grades it | Anant Pawar's team, after a live-review call to confirm authorship | Jai, who will "kill and restart your crawler" and query your ask-box directly |
| Target source | Real Zepto (+ Blinkit, Instamart researched) | A local fake server (`quickshelf_mock.py`) — no real site involved at all |
| Deliverable | A private prototype, NDA-covered, not meant to be shared outside the process | A CSV + repo/zip emailed to `jai@trynetr.com`, explicitly meant to be read and run by them |

## 2. Scope: data source

- **unfairIQ**: real-world scraping — Blinkit, Zepto, Instamart, each a different
  live platform with real bot-detection, real rate limits, real DOM/API drift.
  Needed genuine browser automation (Playwright + CDP) to get past anti-bot checks.
- **Netr**: Part 1 asks for the *same kind of thing* (real Zepto, find-the-endpoint,
  call it directly) — directly reusable, see `REFERENCE_prior_pipeline.md` §1.
  Part 2 is different: a **local Python mock** (`quickshelf_mock.py`), not a real
  site. No bot detection, no CDP/managed-Chrome dance needed for Part 2 — rate
  limiting (429 + `Retry-After`), occasional 500/502, silent empty results, a slow
  store, and a day where a store's traffic silently redirects to another store id
  are all *simulated on purpose*, scripted into the mock, not discovered by probing.

## 3. Scope: what has to be built

- **unfairIQ**: collection pipeline only — crawler/capture/parse/quality/dedup/
  drift/publish. Stopped at an in-memory "publish store"; no brand-manager-facing
  page, no chat assistant. Postgres/S3/AWS were explicitly out of scope (local
  fs + in-memory stand-ins, see `DECISIONS.md` ADR-001).
- **Netr Part 2** asks for all 5 pieces end-to-end, explicitly including two
  things the prior repo never had to build:
  1. **A page** a brand manager opens every morning — a real UI deliverable,
     not just backend/pipeline code.
  2. **An ask-box** — an AI chat assistant answering plain-English questions
     ("how did we do on protein bar this week?") *from the collected data*,
     with a requirement to show how its answers are verified correct. The
     prior repo has no analogous component at all — this is new scope, not
     reusable from that project directly (though the data model/quality
     metadata it produces is exactly what an ask-box would need to ground
     its answers in).
- Netr explicitly wants an environment-variable-driven "any AI model" for the
  ask-box; the prior repo's AI involvement was only as a build-process tool
  (Opus/Fable deciding architecture), not a feature of the shipped product.

## 4. Pipeline requirements: same shape, different pressure points

Both want: resumable crawl, content-addressed/idempotent storage, a quality
gate before anything is trusted, versioned parsing, some notion of drift.
Differences in what's actually being tested:

- **Restart semantics.** unfairIQ's idempotent `save()` + capture-as-fetch-event
  design was about not double-counting or losing provenance across *real*
  re-crawls over time (new data point vs. same data re-fetched). Netr's "if we
  stop it halfway and start it again, it must carry on from where it stopped"
  is more literally about **resuming an interrupted run** — skip cells already
  captured, don't restart the whole crawl from zero. Same underlying idea
  (check capture-store state before re-fetching a cell), narrower framing.
- **Failure taxonomy.** unfairIQ's six-class taxonomy (`blocked`,
  `session_expired`, `layout_drift`, `missing_product`, `timeout`,
  `parser_defect`) was built against real-world platform failure modes.
  QuickShelf's mock deliberately exercises a near-identical but not-identical
  set: HTTP 429 w/ `Retry-After`, 500, 502 (only on one specific
  day+store+page>1 combo), a "soft" empty-result 200, a slow store (8s delay,
  30% of its requests), and a store-id redirect on one day — these map onto
  `rate_limited`/`blocked`-ish classes but the mock's specific triggers
  (keyed off hidden config: `_C["bad_day"]`, `_C["slow"]`, `_C["moved"]`) are
  things to discover empirically from this mock, not assume from the old
  taxonomy.
- **Rate limiting specifics differ.** QuickShelf: token bucket, rate 12/s,
  burst 12, server-side — a generic backoff-on-429-respecting-`Retry-After`
  client works regardless of the exact constants. unfairIQ's rate limiter was
  the client-side mirror of a similar assumed server limit; same client-side
  pattern applies here.
- **Quality/trust reporting** is explicitly requested in near-identical words:
  unfairIQ's "zero errors in critical fields, guarantee per published row,
  not a whole-batch veto" vs. Netr's "decide whether the data can be trusted,
  and say what was and wasn't measured" — same idea, Netr's wording is more
  open-ended (no fixed critical-field list is given; QuickShelf's fields are
  `in_stock`, `price`/`mrp`, `position`, `sponsored`, `total` — decide which
  of these are "critical" and justify it instead of copying unfairIQ's list
  verbatim).

## 5. What does NOT carry over

- **Bot detection / managed-Chrome / CDP handshake** (unfairIQ §1 in
  `REFERENCE_prior_pipeline.md`) — irrelevant to Part 2, QuickShelf is a plain
  local HTTP server with no anti-automation behavior at all. Still directly
  relevant to **Part 1** (real Zepto).
- **Sponsored-vs-organic dedup subtlety** (same product appearing twice, ads
  not always first) — this was a real-Zepto-API finding. QuickShelf's `serp()`
  does model sponsored slots (`sponsored: true` at fixed positions 1 and 5,
  can duplicate a brand already in organic results under a "push" scenario)
  but it's unconfirmed whether the exact same dedup edge case (same product
  appearing as both an ad and an organic row) occurs in the mock's output —
  check this empirically against QuickShelf before assuming the old dedup key
  design transfers unchanged.
- **NDA/business content** of the unfairIQ `memory.md` (client identity, fee
  negotiation, legal risk notes) — not technical, not reused, not relevant.

## 6. Net takeaway

Part 2's crawler/storage/checks (pieces 1-3) are close enough to the unfairIQ
pipeline's architecture that it's a strong starting design, not a rebuild from
scratch — access-registry-style enable/disable, token-bucket rate limiting,
content-addressed capture storage, per-row quality gate + batch drift gate,
and a lineage-keyed publish step all transfer conceptually. Pieces 4-5 (the
brand-manager page, the ask-box) and all of Part 1's real-Zepto bot-handling
are the genuinely new work for this take-home.
