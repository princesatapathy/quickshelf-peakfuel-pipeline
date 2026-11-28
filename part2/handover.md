# Handover — Build Part 2 piece 1+2 (crawler/storage) + piece 4 track 1 (shared metric module) + piece 5 tool implementations

Written per the standing rule: checkpoint before stopping, not just a status dump.

## What's actually done, verified

- **Piece 1 (crawler)**: complete, resumability proven live (kill/restart, 0 mismatches). No open issues.
- **Piece 2 (storage)**: complete. Price-anomaly layered fix verified at 7.93% (444/5602). Resumability re-verified with a genuine partial-resume diff (0 mismatches across 5602 rows after deleting and re-promoting half the grid).
- **Piece 4 track 1 (shared metric module)**: `visibility-metrics.ts` (12 pure functions) + `report-data.ts` (I/O assembly) built, tested, advisor-reviewed twice. Real bugs found and fixed: performance (60s→773ms via bulk load), ground-lost gains leaking into "losses," stockout cause-attribution being store-wide instead of (store,keyword)-scoped, determinism (missing ORDER BY), a getRollup keyword-filter gap (city-scoped visibility was silently returning all-keyword share).
- **Piece 5 tool implementations**: all 6 tools (`describeDataset`, `getVisibilityTrend`, `getGroundLostBreakdown`, `getStockEvents`, `getAnomalyEvents`, `getFilteredRows`) built from scratch in `D:\Work\Assignment\.claude\worktrees\part2-askbox-1b3251\part2\src\` — they did not exist as code before this session, despite PR #2's framing suggesting otherwise. Each calls into `report-data.ts`/`visibility-metrics.ts` for every number and mints citable values into `row-citation-registry.ts`. Fixed after advisor review: 3 of the 6 weren't real tools (needed pre-computed inputs from a caller — rebuilt as self-contained DB-backed functions); `getFilteredRows` ignored store aliasing/dedup; `getAnomalyEvents`' stockout events initially surfaced every single-day noise flicker instead of only sustained (3+ day) runs. 218/218 tests green.
- **4 Codex findings from PR #1's review, all real, all fixed**: (1) `promote-capture.ts` could promote a page while a sibling hadn't been crawled yet, never revalidating later — fixed by deferring the whole decision until every expected sibling has at least been attempted (not just requiring success); has its own cross-run regression test now, the first unit test `promote-capture.ts` has ever had. (2) `computeHeadline` received unfiltered ground-lost entries (could name a gain as "biggest loss") — fixed by filtering to negative deltas before the headline call. (3) Dominance/stockout streak detectors conflated "day not measured" with "measured day, zero real activity" — added an explicit `measured: boolean` field to `SponsoredDominanceObservation`, fixed both detectors, added a regression test. (4) `tsconfig.json` was missing `allowImportingTsExtensions`/`noEmit` — added, confirmed a clean `tsc --noEmit` run with zero manual flags needed.

## Known gaps, disclosed not hidden

- **Period-summary confidence/mixed** (via `summarizeCellConfidence`) from the frozen piece-5 contract is NOT built — `getVisibilityTrend`'s period summary has deltas and contributingStores/notMeasuredStores but no confidence field yet.
- **`detectSponsoredDominanceOnsets` dates an onset on the day the streak crosses threshold**, not the day the push actually started — BACKGROUND.md asks "since when," and these differ by 2 days on the real data. Flagged to the orchestrator as a decision (propose an additive streak-start-day field), not resolved.
- **`bad-day-page-gt1` eval fixture may have a stale assumption**: it expects S01/protein-bar/11-09 page 1 to read as measured, but on the real data that specific cell is independently unpromoted that day by the unrelated price-anomaly residual (piece 2's ~8% rate). The tool is reporting the honest real state; the fixture's ground truth may need revisiting by whoever owns eval-fixtures.ts.
- **Two branches of the repo are now ahead of each other and will need reconciling**: `part2-crawler` (main checkout, `D:\Work\Assignment\part2`) has all of piece 1/2/4-track-1 plus the 4 Codex fixes. The `claude/part2-askbox-1b3251` worktree has all of that PLUS the piece 5 tools, synced in by file copy (not a git merge) since PR #2 is still open. Whoever merges these needs to reconcile `Chatlog.md` (diverged between the two) and confirm the copied files (`report-data.ts`, `visibility-metrics.ts`, `tier-b-store.ts`, `reference-data.ts`, `promote-capture.ts`, `coverage-table.ts`, `price-anomaly.ts`, `crawler-main.ts`, `tsconfig.json`) land via a real merge of `part2-crawler`, not as separate askbox-branch commits.
- **BACKLOG.md line 42** (the promote-capture revalidation gap) is now fixed — the file is stale and needs the orchestrator to update it (not mine to edit).

## Where to pick up

1. Get the piece-5 tool fixes approved/reported (the full write-up is already sent to the orchestrator and logged in both Chatlog.md files).
2. Resolve the two open decisions above (onset dating, the eval-fixture mismatch) with the user.
3. Reconcile the two branches into one before anything gets merged for real.
4. If continuing the shared metric module: build the missing confidence/mixed period-summary fields, or explicitly decide `measuredWeightFraction` is the accepted replacement (BACKLOG.md line 37 already flags this as an open, non-urgent question).

## Proof files
- `part2/SS/piece2-promotion-and-confidence-wiring-proof.txt`, `piece4-shared-metric-module-proof.txt` (main checkout)
- `part2/SS/piece5-tools-live-proof.txt` (askbox worktree)
- `part2/SS/parser-and-pure-modules-tests.txt` (main checkout, 144 tests), `piece5-tools-tests.txt` (askbox worktree, 218 tests)
