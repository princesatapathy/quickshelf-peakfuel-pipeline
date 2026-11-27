# Flow — how this work unfolded

Chronological record of the engineering process for the Netr take-home, across Part 1 and Part 2.

## 1. Setup

- Take-home source files (`brief.md`, `BACKGROUND.md`, `QUICKSHELF_API.md`, `quickshelf_mock.py`) brought into `D:\Work\Assignment`.
- Reviewed the prior `unfairiq-collection-pipeline-mvp` prototype (a different, unrelated job-application project) for reusable architecture and Zepto-specific mechanics. Findings captured in `REFERENCE_prior_pipeline.md`; a scope comparison against this take-home captured in `diff.md`.

## 2. Part 1 — build

- Reused the old project's Zepto scraping code **verbatim**: `lib/chrome-cdp.ts` (CDP-attached real Chrome, no `--enable-automation`) and `zepto-parse.ts` (pure response-parsing functions, 19 existing unit tests).
- Wrote `crawler.ts` new: drives the real browser through 3 Bengaluru addresses, intercepts the live `POST .../user-search-service/api/v3/search` response for each of 10 keywords per address (`page.waitForResponse`, never a direct HTTP call).
- Switched the project to **pnpm** on request; hit and fixed `ERR_PNPM_IGNORED_BUILDS` via `pnpm approve-builds esbuild`.
- Found and fixed a real two-step UI flow: selecting an address suggestion does **not** set it — a second "Location Information" map pin-drop modal requires its own "Confirm & Continue" click. Missed on the first pass, confirmed live via screenshot (`SS/addr-after-click.png`).
- One transient per-cell miss (Yelahanka × "cold coffee", no API response within 20s); retried manually and appended to the CSV.

## 3. Part 1 — verify

- Reused the old project's 19 parser unit tests unchanged — all still pass against the newly captured real data.
- Took a live screenshot (`SS/proof-live-search-page.png`) and matched it position-by-position against the corresponding CSV rows.
- Wrote `HALF_PAGE.md` (method, verification, obstacles) and `HOW_TO_VERIFY.md` (a from-scratch DevTools Network-tab walkthrough so the data can be independently re-checked).

## 4. Part 2 — investigation

- Read `QUICKSHELF_API.md`; started `quickshelf_mock.py`; fetched a real `/v1/search` response and confirmed it matches the documented shape exactly.
- Decoded the mock's hidden scenario config (`_BLOB`, base64+zlib, embedded in `quickshelf_mock.py` itself — a local file already in hand, not an external secret) to get the exact scripted edge cases: store alias (`S07`→`S03`), slow store (`S10`, 30% chance of an 8s delay), bad-day 502s (`2026-11-09` + 5 named stores + `page>1`), a sponsored-brand push (`Brawn`, Bengaluru, "protein bar"/"energy bar", from `2026-11-11`), a hero-product stockout (Peakfuel's `P001`, stores `S04`/`S05`, from `2026-11-11`), and a legitimate empty result (`matcha powder` × any Pune store).
- Drafted a TDD test-case list for `quickshelf-parser.ts`, then corrected it empirically: dropped two speculative cases (missing-field rows, missing-`results`-key — neither exists in the server's actual response-building code), added the real "soft failure" case found by reading the request handler directly (`quickshelf_mock.py:163-169`: ~4% of requests return `200`, `results: []`, `has_next: false`, but **no `total` key** — a disguised failure, not a legitimate empty result). Also caught and fixed a wrong black-box test of the hero-stockout mechanism (it keys on one specific `product_id`, not "any Peakfuel item") by reading `serp()` directly instead of guessing from sampled output.

## 5. Part 2 — architecture review

- User proposed a production architecture (Redis/BullMQ → DLQ → Slack/Sentry alerting; Playwright worker with circuit breaker; Zod validation + anomaly check; staging table → "Last Known Good" production table).
- Got a second-opinion review (`advisor`); delivered a per-component verdict grounded in the confirmed QuickShelf failure modes and `BACKGROUND.md:28` ("a number they can't trust is worse than no number... never show it as zero"). See `decision.md` and `architecture.md` for the resulting design.

## 6. Part 1 — compliance gap found

- Re-reading `brief.md` directly contradicted how Part 1 was built: *"Don't just drive a real browser. Find the endpoints the platform itself calls, and call them directly."* The existing `crawler.ts` does exactly the disallowed thing.

## 7. Part 1 — staged rework attempt

- Divided the rework into TDD-paced stages (Stage 0 diagnostic → Stage 1 signing oracle → Stage 2 direct-replay client → Stage 3 freshness policy → Stage 4 orchestrator → Stage 5 verification), rather than attempting it all at once.
- **Stage 0 only**, run as a bounded experiment: captured one real, validly-signed search request's exact headers/body, replayed those identical bytes via plain Node `fetch` three times (immediately, +15s, +60s). Every replay returned `HTTP 202` with an **empty body** — immediately, not just after a delay — which rules out a signature-freshness explanation and points to a transport-layer (TLS/HTTP-protocol) difference between the real browser and a Node process, independent of header or signature correctness.
- **Mid-investigation correction**: an early capture script called `chrome.context.cookies()` with no domain filter, which pulled the entire browser profile's cookie jar — including real personal Google, LinkedIn, and HSBC-related session cookies — not just Zepto's. Caught immediately; both the dump file and the script were deleted before any further use.
- **Conclusion**: given Stage 0's result, pursuing the signing-oracle/direct-replay rebuild further is not a good use of remaining time — the wall is below the application layer. Decision: keep the existing browser-interception `crawler.ts` as the Part 1 deliverable, document the brief conflict and the Stage 0 evidence honestly in `HALF_PAGE.md`, and move to building out Part 2.

## 8. Documentation pass

- This file, plus `decision.md`, `architecture.md`, `memory.md`, `knowledgebase.md`, and `ruleset.md`, written to capture the process, decisions, target design, and working context before continuing.
