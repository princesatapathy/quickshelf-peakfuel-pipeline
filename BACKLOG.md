# Backlog — decided in chat, not yet built

Everything below has a decision behind it (see `decision.md` for the reasoning) but no code yet. This is a tracking list, not a design doc — each line points at the decision that explains *why*, and says what "done" looks like.

## Part 2 — pieces not yet implemented at all

- **Piece 1, Crawler:** **implemented and verified** (`decision.md` §20) — `quickshelf-parser.ts`, `work-queue.ts`, `failure-classifier.ts`, `retry-policy.ts`, `capture-store.ts`, `crawl-dispatch.ts` (BullMQ/Redis), `rate-limiter.ts`, `quickshelf-client.ts`, `crawler-main.ts` all built and tested. Live grid completed (5712 rows: 110 dead, 5602 success, 0 failed). Kill-mid-run + restart proof done with zero overlap/zero loss (`part2/SS/resumability-kill-restart-proof.txt`) — brief's own grading method, satisfied. One real concurrency bug found and fixed in `rate-limiter.ts` (see §20); BullMQ/Redis overhead verdict also logged there for the README.
- **Piece 2, Storage:** Tier A capture table + Tier B verified table, coverage table. Schema sketched (`architecture.md`), not created.
- **Piece 3, Checks:**
  - Page-level quality gate — described, not coded.
  - `price-anomaly.ts`, `batch-anomaly.ts`, `composition-anomaly.ts` — **implemented** (`decision.md` §19, test lists approved and built, 15/15 new tests passing, committed on `part2-crawler`).
  - Stock-flip tracking (`in_stock` boolean transitions as business-change events) — technique approved (`decision.md` §15), no test list drafted yet.
  - Integrity/re-fetch check (Tier A vs Tier B equality; ML alternative rejected in `decision.md` §13) — technique approved, no test list drafted yet. **Flagged, not yet resolved:** needs confirming whether `serp()` can ever produce mismatched-but-200 content at all once a capture gets past the quality gate — if it can't, this check never has anything real to catch on this mock and shouldn't gate promotion until that's settled.
  - Drift/staleness detector — approved as production-only, pure-function + hand fixtures (`decision.md` §15). Needs writing even though it never fires against this mock, since it's a real deliverable piece for the README.
  - LKG + confidence meter, page-granularity splice, min-confidence + mixed flag for cell-level rollups (`decision.md` §10/§11/§14/§18) — **the pure rendering functions are implemented** (`resolvePageDisplay`/`summarizeCellConfidence`, 10/10 tests, committed on `part2-crawler`), but not yet wired to a real Tier B reader — piece 2's actual storage still needs to map real rows into the shape these functions expect.
- **Piece 4, The page:** the confidence/splice rendering logic is implemented (above) but nothing else — no actual page/UI exists yet, and the rendering functions aren't wired to real data since piece 2 (storage) doesn't exist yet either.
- **Piece 5, Ask-box:** not started at all — no design conversation yet either.

## README answers owed (design-only, never meant to be code here)

- Stock-velocity-on-quantity check — what we'd add if the platform exposed a unit count (`decision.md` §15).
- Drift/staleness detector's production role, same item as above.
- The 40 stores × 150 keywords × 4×/day scaling answer generally — these two items are its concrete content, but the full write-up isn't drafted yet.

## Explicitly rejected, logged for the record (not backlog — closed, not pending)

- ML model for price-anomaly detection (`decision.md` §12).
- ML model for the integrity/re-fetch check (`decision.md` §13).

## Still open, unresolved as of this doc's creation

- Kafka for the admin alert bridge, proposed earlier this session for piece 3 — same category of pushback, also not yet resolved.

## Resolved since this doc's creation

- BullMQ re-proposal for piece 1 (was listed above as unresolved) — resolved by `decision.md` §16 (reinstated for dispatch only, SQLite still the sole resumability source of truth) and built/proven in §20. The overhead-vs-benefit question itself is logged in §20's "overhead verdict" for the README, not left open.
