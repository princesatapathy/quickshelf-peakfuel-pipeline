# Backlog — decided in chat, not yet built

Everything below has a decision behind it (see `decision.md` for the reasoning) but no code yet. This is a tracking list, not a design doc — each line points at the decision that explains *why*, and says what "done" looks like.

## Part 2 — pieces not yet implemented at all

- **Piece 1, Crawler:** `work-queue.ts`, `failure-classifier.ts`, `retry-policy.ts`, `capture-store.ts` — test list approved (`architecture.md` piece 1, bottom), zero code written. Done = tests pass, screenshot taken, a real live backfill run against `quickshelf_mock.py` completes, and a kill-mid-run + restart actually resumes (brief's own grading method).
- **Piece 2, Storage:** Tier A capture table + Tier B verified table, coverage table. Schema sketched (`architecture.md`), not created.
- **Piece 3, Checks:**
  - Page-level quality gate — described, not coded.
  - `price-anomaly.ts` (item-level, z-score + Zero Bounce + history-poisoning guards) — the **technique** is decided (`decision.md` §11); the **test list** (user's pasted 5 cases) was offered as "my discussion," never formally approved, and still needs the MRP-discount case and the case-8 fixture fix from this session folded in. Test list still needs to be shown and approved before any test code is written.
  - `batch-anomaly.ts` (batch-level, scoped by field class to avoid the Brawn-push collision) — same status: technique decided (`decision.md` §11/§15), test list not yet approved.
  - `composition-anomaly.ts` (sponsored-slot-share drift, user's proposal) — same status: technique approved (`decision.md` §15), test list (the user's 3 cases) not yet formally confirmed.
  - Stock-flip tracking (`in_stock` boolean transitions as business-change events) — technique approved (`decision.md` §15), no test list drafted yet.
  - Integrity/re-fetch check (Tier A vs Tier B equality; ML alternative rejected in `decision.md` §13) — technique approved, no test list drafted yet. **Flagged, not yet resolved:** needs confirming whether `serp()` can ever produce mismatched-but-200 content at all once a capture gets past the quality gate — if it can't, this check never has anything real to catch on this mock and shouldn't gate promotion until that's settled.
  - Drift/staleness detector — approved as production-only, pure-function + hand fixtures (`decision.md` §15). Needs writing even though it never fires against this mock, since it's a real deliverable piece for the README.
  - LKG + confidence meter, page-granularity splice, min-confidence + mixed flag for cell-level rollups (`decision.md` §10/§11/§14) — fully designed, zero code.
- **Piece 4, The page:** not started. Needs piece 2/3's real output to render against (or hand-authored fixtures for the pure rendering/rollup functions, which *can* start now).
- **Piece 5, Ask-box:** not started at all — no design conversation yet either.

## README answers owed (design-only, never meant to be code here)

- Stock-velocity-on-quantity check — what we'd add if the platform exposed a unit count (`decision.md` §15).
- Drift/staleness detector's production role, same item as above.
- The 40 stores × 150 keywords × 4×/day scaling answer generally — these two items are its concrete content, but the full write-up isn't drafted yet.

## Explicitly rejected, logged for the record (not backlog — closed, not pending)

- ML model for price-anomaly detection (`decision.md` §12).
- ML model for the integrity/re-fetch check (`decision.md` §13).

## Still open, unresolved as of this doc's creation

- BullMQ, re-proposed this session for piece 1 — reopens a decision already made and reasoned through in `decision.md` §6 (Redis/BullMQ dropped for disproportionate volume: ~6,000 requests over 14 days). Pushback given in chat; not yet resolved either way.
- Kafka for the admin alert bridge, proposed earlier this session for piece 3 — same category of pushback, also not yet resolved.
