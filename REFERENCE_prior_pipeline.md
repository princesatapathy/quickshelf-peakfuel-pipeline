# Reference: prior quick-commerce collection pipeline (built earlier)

Source repo: `C:\Users\91870\Downloads\unfairiq-collection-pipeline-mvp`
(built for a different, unrelated contract application — technical findings only,
no client-confidential content copied here; that repo's `memory.md` is NDA-marked
and deliberately excluded).

Directly relevant to this Netr take-home: Part 1 (scrape Zepto, find the real
endpoint) and Part 2 (crawler → storage → checks → page → ask-box) are close to
what that repo already solved for Zepto specifically.

## 1. Zepto scraping — the actual mechanics (Part 1)

- **The real search API**: `POST bff-gateway.zepto.com/user-search-service/api/v3/search`.
  The page calls it itself ~1-2s after `load` — not in the initial HTML/RSC payload.
  An early "Zepto has no API" conclusion was wrong; it came from only capturing
  JSON/HTML content-types for a few seconds right after load. Fix: capture
  **every** response, unfiltered, for 10-15s after navigation.
- **Response shape**: `layout[]` widgets named `SEARCHED_PRODUCTS_<offset>` (3 items
  each), interleaved with `TOP_FILTERS`, `PCA_SPONSORED_BRANDS` banners, and an
  `ORTHOGONAL_CROSS_SELL_WIDGET` (NOT search results — must exclude it).
  Each item's `productResponse`: `product.name`/`brand`, `productVariant.id`,
  `formattedPacksize`, `discountedSellingPrice` + `mrp` (both in **paise**),
  `availableQuantity` (int), `outOfStock` (bool), `storeId`, `position`,
  `meta.tagsV2[].tagType === "SPONSORED"` marks a paid slot.
  Top level: `totalProductCount`, `hasReachedEnd`, `nextPageParams.pageNumber`.
- **Sponsored slots are real and common**: 15 of 30 slots were ads in one capture.
  Same product can appear twice (once as ad, once organic) — NOT a duplicate to
  drop; dedupe key must include the sponsored flag (see §2 dedup).
  **"Ads render first" is false on real data** — verified a pair with organic at
  position 15 and the ad for the same variant at position 24. Don't hardcode
  ad-first logic for rank/dedup.
- **Out-of-stock items are filtered server-side**, never observed in rendered
  results — `meta.oos_organic_products` can be nonzero while
  `oos_products_shown_count: 0`. A product vanishing between two crawls is the
  real OOS signal more than `outOfStock: true` appearing in a live row.
- **Bot detection is the real blocker, not content-type/timing alone**: a
  plain Playwright-launched browser (`navigator.webdriver = true`, or headless)
  gets blocked — Zepto 429, Blinkit 403 challenge page — even from a fresh,
  signed-out profile. A normal headed Chrome launched via
  `--remote-debugging-port` + `connectOverCDP` (no `--enable-automation` flag,
  `navigator.webdriver = false`) gets the real product grid. This was re-verified
  later and headless specifically is what got blocked, not "automation" in
  general — confirm current behavior again before relying on it, platforms change.
  **Also found later**: calling the endpoint directly via Node's own HTTP client
  (not through the real browser's network stack) got a 403 even with identical
  cookies/JS environment — the TLS/HTTP2 fingerprint differs. If replaying
  `fetch`/`curl` directly against a real site's API (not QuickShelf's mock),
  expect this to matter.
- **Login made no observed difference** on Blinkit (top-4 results byte-identical
  logged-in vs logged-out, same query). Simplifies real-world collection:
  anonymous session was enough for price/stock data in that test.
- **Address/location flow**: Zepto's address-set is a full-page Server Action
  (no visible JSON call); once a profile already has a saved location, the
  "Select Location" button is replaced by the resolved zone name — scripts need
  a short-timeout check-then-fallthrough, not a selector that assumes the modal
  always appears.
- **Endpoints can move** — a later check found Zepto serving from
  `GET search-federator-service/api/v3/search` instead of the original
  `POST .../v3/search`; don't assume a captured endpoint is permanent. Build in
  a cheap unfiltered-network-capture script to re-discover it if parsing starts
  returning nothing.

## 2. Pipeline architecture (Part 2 — crawler / storage / checks)

Built as: scheduled job → access-registry check → rate limit → capture → raw
evidence saved unchanged → versioned parser → normalised observation → quality
checks → dedup → publish. A lineage key links job → capture → parser version →
observation. Directly maps onto Part 2's 5 pieces (crawler, storage, checks,
page, ask-box) — pieces 1-3 are essentially this pipeline; the mock QuickShelf
server replaces the real Zepto capture step.

- **Capture = a fetch event, not just content.** `captureId` is derived from
  `(sourceId, cityOrZone, fetchedAt, contentHash)` — so re-fetching identical
  bytes later (new data point, or same search in a different zone) gets a
  distinct capture id, while the raw bytes themselves are stored once per
  content-hash under a shared blob store (`blobs/<contentHash>.raw`). Avoids
  the bug where two genuinely different fetch events collapse onto one id just
  because the bytes matched. `load()` recomputes the hash and throws if the
  stored bytes no longer match — cheap tamper/corruption check.
- **Resumable crawl** (the brief's "if we stop it halfway and restart, it must
  carry on") = replaying the access-registry + capture-store state: a crawl
  plan is a list of (store, keyword, day) cells; on restart, skip any cell
  whose capture already exists for that exact input tuple, rather than
  re-fetching everything. Idempotent `save()` (same four inputs → no-op) makes
  "run the crawler twice" safe by construction.
- **Access registry**: per-source enable/disable switch. `disable(sourceId, reason)`
  only ever touches that one source; re-enabling is a deliberate `review()` call,
  never automatic. Pairs with auto-disabling on severe failure classes
  (`blocked`, `layout_drift`, `parser_defect` — deterministic/structural
  failures) while leaving transient ones (`timeout`, rate-limit) to just retry.
- **Rate limiter**: simple per-source token bucket / min-interval, with
  concurrent calls for the same source serialized on a stored promise chain
  (avoids a race where two concurrent callers both read "I have budget").
  QuickShelf's mock server *is* exactly this kind of limiter (12 req/s,
  burst 12, 429 + `Retry-After` when exceeded) — the crawler needs to read
  `Retry-After` and back off, not just blind-retry.
- **Quality checks / "what was and wasn't measured" (brief's Part 2 piece 3)**:
  the rule used was "zero errors in critical fields (price, pack/units,
  availability, location) for every row that gets PUBLISHED" — a per-row gate,
  not a whole-batch veto. Separately, a **batch-level layout-drift gate**:
  if ≥50% of cards in a capture fail to parse or fail quality, treat the whole
  batch as structurally broken (`layout_drift`) and publish nothing from it
  (count those rows as `withheld`, not silently dropped) — protects against
  publishing confidently-wrong data when the upstream shape changed.
  Every rejected row is reported with its reason, not just a count.
- **Dedup**: exact-key on `(productVariantId/product_id, storeId, isSponsored)`
  within one capture. A sponsored and organic slot of the same product are
  TWO observations (see §1), not a duplicate. True duplicates (same key twice)
  keep the lowest `position` / first occurrence.
- **Drift detection**: a golden-capture regression test (re-parse a known-good
  fixture through the SAME quality gate the live pipeline uses, so the gate's
  logic is tested against ground truth) plus a low-volume canary (diff a fresh
  sample's row count against last-known-good).
- **Observation identity vs. job idempotency are two different keys** — worth
  remembering, it was a real bug once: row-level idempotency
  (`observationId = captureId:parserVersion:observationKey`) must NOT include
  the job/run id, or a brand-new job id re-publishes every row as "new" even
  though it's the same underlying capture+parser. Job-level idempotency
  (`bindJobToCaptureAndParser(jobId, captureId, parserVersion)`) is a separate
  guard: same job id retried against the same capture+parser is a no-op; same
  job id against a *different* capture or parser version throws (stops a bug
  from silently mixing two runs' provenance).
- **Parser versioning**: `{sourceId, version, parse(capture, rawContent) -> {observations, failures, unparseableCards, cardsInResponse}}`. Keeping `cardsInResponse` as a
  single number produced once by the parser (rather than re-derived in
  multiple places) avoids accounting drift between modules.
- **Failure taxonomy** used: `blocked | session_expired | layout_drift |
  missing_product | timeout | parser_defect`. Reusable almost as-is for
  QuickShelf, which models `429` (rate limit), `500`/`502` (hard failures),
  silent empty-result "soft" failures, slow/stalled responses, and a
  store-redirect ("moved") edge case — i.e. the mock is deliberately testing
  the same failure classes this taxonomy already names.
- **Job report shape**: closed-set fields (`cardsInResponse`, `unparseable`,
  `parsed`, `qualityRejected`, `withheld`, `duplicates`, `published`,
  `alreadyPublished`) with invariants checked in tests, e.g.
  `cardsInResponse === unparseable + parsed`,
  `parsed === qualityRejected + withheld + duplicates + published + alreadyPublished`.
  Good shape to copy for "how you checked it is right" (Part 1) and the
  "what was and wasn't measured" page (Part 2).

## 3. What was explicitly simplified/stubbed (YAGNI calls worth repeating)

- Local filesystem instead of S3, in-memory array instead of Postgres — real
  logic (registry, rate limit, parsing, quality, dedup, drift, lineage) was
  built for real; only the storage backends were stand-ins.
- No fuzzy/pg_trgm product matching — exact-key only, by design.
- Plain TS types instead of a validation library (zod) — removed on the
  reasoning that parsing our own just-written JSON isn't a trust boundary;
  the content-hash check is the real integrity guarantee.
- DOM-scraping parser was built, validated, then deliberately *not* wired into
  the pipeline — kept only as an offline cross-check, because the API source
  was strictly better (gives integer stock, DOM only gave a boolean) and a
  second production parser per source wasn't needed.

## 4. Process lessons (apply directly to the 4-day Netr clock)

- **Stop iterating against a live/flaky target. Capture one known-good
  response once, then TDD against that fixture.** Every live-site iteration
  is slow and risks tripping an unrelated issue (tab crash, rate limit,
  stale selector) before the real bug is even isolated. This matches
  QuickShelf exactly — it's a local mock specifically so Part 2 can be built
  this way from the start.
- A narrow capture filter (watching only JSON content-type, only a few
  seconds after load) reads as "nothing exists" — re-check unfiltered before
  concluding a source has no API.
- Assuming one platform resembles another because they share a frontend
  framework was wrong twice (Instamart assumed to resemble Zepto because both
  are Next.js — it's actually a plain REST API like Blinkit). Verify each
  platform's actual network traffic independently, don't extrapolate.
- `process.exit(0)` needed explicitly when a script holds a live
  connection open (same category of gotcha if the real crawler keeps a
  browser or socket alive).

## 5. Mapping to the Netr brief specifically

| Netr brief ask | Prior repo's answer |
|---|---|
| "Find the endpoints the platform itself calls, call them directly" (Part 1) | §1 above — exact method already proven on Zepto |
| "If we stop it halfway and restart, it must carry on" (crawler) | §2 capture-as-fetch-event + idempotent save |
| "Decide whether the data can be trusted, say what was/wasn't measured" (checks) | §2 quality-checks + layout-drift gate + job-report invariants |
| "Tell us what you ran into... rate limits and retries... bot checks" (Part 1 half-page) | §1 bot-detection findings, §2 rate limiter |
| README: "where you disagreed with the AI's code" | DECISIONS.md in the prior repo is a literal worked example of this — an Opus architect agent decided, a Sonnet session implemented/pushed back, every decision logged with rationale and status |

Not reusable as-is: QuickShelf's data model (stores/keywords/day/page) is
simpler than Zepto's real response and has no sponsored-vs-organic pairing
quirk built in from what's been read so far — don't assume the dedup-key
subtlety in §1/§2 applies until confirmed against QuickShelf's actual output.
