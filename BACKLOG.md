# Backlog — decided in chat, not yet built

Everything below has a decision behind it (see `decision.md` for the reasoning) but no code yet. This is a tracking list, not a design doc — each line points at the decision that explains *why*, and says what "done" looks like.

## Part 2 — pieces not yet implemented at all

- **Piece 1, Crawler:** **implemented and verified** (`decision.md` §20) — `quickshelf-parser.ts`, `work-queue.ts`, `failure-classifier.ts`, `retry-policy.ts`, `capture-store.ts`, `crawl-dispatch.ts` (BullMQ/Redis), `rate-limiter.ts`, `quickshelf-client.ts`, `crawler-main.ts` all built and tested. Live grid completed (5712 rows: 110 dead, 5602 success, 0 failed). Kill-mid-run + restart proof done with zero overlap/zero loss (`part2/SS/resumability-kill-restart-proof.txt`) — brief's own grading method, satisfied. One real concurrency bug found and fixed in `rate-limiter.ts` (see §20); BullMQ/Redis overhead verdict also logged there for the README.
- **Piece 2, Storage:** **complete** (`decision.md` §22/§24) — `tier-b-store.ts`, `promote-capture.ts`, `coverage-table.ts`, `isPriceOutOfMrpBounds` all built and verified. The 43.2% price-anomaly defect is fixed (layered gate: MRP-bounds check always on, tuned z-score check behind it, user's explicit "both, layered" choice) — final verified rate is **7.93%** (444/5602), independently confirmed against the real database. Resumability re-verified with a genuine partial-resume test (not just a 0/0 rerun): 0 mismatches across all 5602 rows after deleting and re-promoting the back half of the grid.
- **Piece 3, Checks:**
  - Page-level quality gate — **implemented** (`decision.md` §21, 8/8 tests, built as part of piece 2's promotion pipeline). `rejected:quality_gate` count is 0 on this mock, as expected (no quality-gate-triggering scenario exists in `quickshelf_mock.py`'s chaos layer).
  - `price-anomaly.ts`, `batch-anomaly.ts`, `composition-anomaly.ts` — **implemented and fixed** (`decision.md` §19/§22/§24). Final residual rejection rate 7.93%, down from 43.2% — still 100% false positives by construction on this mock (no real price corruption exists), a deliberate accepted tradeoff, not an unresolved defect.
  - Coverage/alerting table — **implemented** (`decision.md` §21/§24, every-page keying, rejection-counts-as-failure). Worst cell now 6/14 consecutive failing days (was 13/14), downstream of the price-anomaly fix. **Still not built:** nothing actually reads this table or sends a notification anywhere — the user explicitly asked for admin notification on failure (prompts #60/#61) and it doesn't exist yet.
  - Stock-flip tracking (`in_stock` boolean transitions as business-change events) — technique approved (`decision.md` §15), no test list drafted yet.
  - Integrity/re-fetch check (Tier A vs Tier B equality; ML alternative rejected in `decision.md` §13) — technique approved, no test list drafted yet. **The store-identity half of the "can `serp()` produce mismatched-but-200 content" question is now resolved: no** (`decision.md` §21 — 0 store_id mismatches found, structurally inactive per `knowledgebase.md`). The price-identity half is effectively answered too by §22: prices are never corrupted, only legitimately variable — so there's no real corruption left for an integrity/re-fetch check to catch on this mock either. Likely closeable as "nothing to build here, documented as a README-only answer" — not yet formally closed.
  - Drift/staleness detector — approved as production-only, pure-function + hand fixtures (`decision.md` §15). Needs writing even though it never fires against this mock, since it's a real deliverable piece for the README.
  - LKG + confidence meter, page-granularity splice, min-confidence + mixed flag for cell-level rollups (`decision.md` §10/§11/§14/§18) — pure rendering functions implemented and now **wired to real Tier B rows** via `page-display-reader.ts` (`decision.md` §22). **Not yet wired:** `summarizeCellConfidence`'s cell-level rollup (nothing yet decides which pages belong to one cell on a given day for this mock's variable per-cell page counts) — likely piece 4's job.
  - New finding, not yet acted on: `getPriceHistory` isn't scoped by keyword, and 46.5% of checked items match more than one keyword in `quickshelf_mock.py`'s category mapping — meaning a product's price can genuinely differ by which keyword found it. Piece 4 needs to handle "which keyword's price do we show" as a real fact about the data. See `decision.md` §22.
- **Piece 4, The page:** no actual page/UI exists yet. Now unblocked on real Tier B data existing, but still blocked on the piece 2 price-anomaly decision above (building it now would render ~43% of pages as falsely-stale LKG fallbacks).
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
- **BACKGROUND.md:15 conflict ("check stock before blaming competition") vs. the approved cause-attribution priority (competitor_push beats stockout).** Found on real data: P001's real stockout and the real Brawn push both start 2026-11-11, same city/keywords, so `attributeGroundLostCause` currently always says "competitor," never mentions the independently-true stockout. User's call, deliberately deferred: "leave it for now" — current competitor-first priority stays as-is, not a bug, a known/documented tradeoff.
- **Two branches (`claude/part2-askbox-1b3251`, `claude/part2-page-a268bb`) carry a "claude/" prefix** from the app's default `branch_prefix` setting. User's call, deliberately deferred: "leave it for now" — not renamed, setting not changed. Revisit before final submission if it matters for the brief's no-AI-attribution spirit.
- **Confidence-meter/LKG machinery (decision.md §10/§14, built and tested in piece 3 — `confidence-meter.ts`/`page-display-reader.ts`) isn't actually wired into the real dashboard module.** `report-data.ts`/`visibility-metrics.ts` instead excludes an unmeasured day entirely and weights the rest (`measuredWeightFraction`) — communicates a similar "say what wasn't measured" idea, but at the aggregate level, not the brief's originally-specified per-cell Last-Known-Good-with-decaying-confidence-label. Found by the UI session (piece 4 track 2), flagged rather than decided — is `measuredWeightFraction` an accepted simplification, or should the real module wire in the existing confidence-meter functions? Not urgent, user's call whenever.

## Codex review findings (user-posted on PRs #1/#3), real bugs, being fixed

5 real findings from an external code review (Codex, posted by the user on their own PRs), relayed to the owning sessions with fixes requested:
- `promote-capture.ts`: a page can promote while a sibling hasn't been crawled yet (assembled count null -> check skipped), and never gets revalidated if that sibling later reveals a real mismatch.
- `computeGroundLost`: still ranks by absolute impact (a gain can outrank a real loss) — need to confirm the headline path actually uses a drops-only-filtered wrapper, not this raw function.
- Dominance/stockout streak detectors conflate "not measured" with "measured zero," letting a real streak survive across a day that should have broken it.
- `tsconfig.json` missing `allowImportingTsExtensions` — `tsc --noEmit` fails clean without it.
- Dashboard coverage denominator only counts cells that have ever promoted, so untracked/never-promoted cells are silently excluded, inflating the reported coverage.

## Resolved since this doc's creation

- BullMQ re-proposal for piece 1 (was listed above as unresolved) — resolved by `decision.md` §16 (reinstated for dispatch only, SQLite still the sole resumability source of truth) and built/proven in §20. The overhead-vs-benefit question itself is logged in §20's "overhead verdict" for the README, not left open.
