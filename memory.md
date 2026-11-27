# Memory — working state for this project

Project-local continuity notes, separate from global cross-project memory. Read this first if picking the session back up cold. Business/NDA content is never stored here — there isn't any in this project; it's a personal job-application take-home.

## Where things stand right now

- **Part 1**: functionally complete and verified (19/19 reused parser tests pass, 894/894 CSV rows across 30/30 address×keyword cells, screenshots and logs in `SS/`). **Known open issue**: the crawler drives a real browser and intercepts responses, which the brief explicitly says not to do ("find the endpoints... call them directly"). A staged attempt to rebuild it as direct HTTP calls was run (see `flow.md` §7) and stopped after Stage 0's diagnostic showed the real blocker is transport-layer (TLS/protocol), not the request signature. **Decision**: keep the current crawler, document this gap and the Stage 0 evidence honestly in `HALF_PAGE.md`. `HALF_PAGE.md` as currently written does **not yet** mention this gap — it needs a short addition before Part 1 is actually final.
- **Part 2**: architecture decided and advisor-reviewed (`architecture.md`), `quickshelf_mock.py`'s hidden scenario config decoded and cross-verified empirically (`knowledgebase.md`). The finalized `quickshelf-parser.ts` TDD test list (7 cases, in `decision.md` §5) has been **approved by the user but no test code has been written yet**. Nothing else in Part 2 (storage, checks, page, ask-box) has been started.

## Immediate next steps, in order

1. Add the brief-compliance gap + Stage 0 evidence to `HALF_PAGE.md` (currently missing this).
2. Write the `quickshelf-parser.ts` test file per the approved 7-case list in `decision.md` §5 — tests first, then implementation, per the user's standing TDD rule.
3. Take a screenshot of the passing tests as proof (user's standing instruction).
4. Continue through `architecture.md`'s pieces in order: crawler → storage → checks → page → ask-box, each with its own "show test cases first" pass where the piece has real logic worth testing.

## Standing instructions that must not be dropped

See `ruleset.md` for the full list. The two most consequential:
- **"Make me understand" / explicit teaching requests → full normal prose, no caveman compression**, for that reply only; everything else stays in the session's configured compressed style.
- **TDD discipline**: show the test case list, wait for explicit confirmation, only then write test code — this has been followed consistently so far and should keep being followed for every new Part 2 module.

## Things already tried and ruled out (don't redo these)

- Rewriting Part 1 as a pure direct-HTTP client without any browser involvement — ruled out by the Stage 0 diagnostic (see `flow.md` §7, `decision.md` §8). Don't restart this without new information that changes the transport-layer finding.
- Treating `quickshelf-parser.ts`'s "missing price/product_id row" and "missing results key" as real test cases — disproved by reading the server's response-building code directly; it always constructs complete dicts.
- Black-box-testing the hero-stockout scenario by filtering on `brand === "Peakfuel"` generally — wrong; it keys on one specific `product_id` (`P001`). Always re-derive from `serp()`'s source when testing a scripted scenario, not from sampled output.
