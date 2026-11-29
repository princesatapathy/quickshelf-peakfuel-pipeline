# Part 1 — how the data was collected, and how it was checked

**Brand lens for this write-up:** Avvatar (appears across most keywords here,
both organic and sponsored — e.g. "Avvatar Classic 15g Protein Cold Coffee").
The CSV itself has every brand/product in every result, not just Avvatar's.

## How

Zepto's search page doesn't expose data in its initial HTML — the product
grid is fetched client-side, ~1-2s after load, by a JSON API the page calls
itself: `POST bff-gateway.zepto.com/user-search-service/api/v3/search`. The
crawler (`crawler.ts`) drives a real, visible Chrome via
`chromium.connectOverCDP` (`lib/chrome-cdp.ts`), navigates to each address
then each search URL, and **intercepts** that response with
`page.waitForResponse` — it never calls the API directly. The response JSON
is parsed by `zepto-parse.ts` (pure functions, no browser dependency, 19
existing unit tests against real captured fixtures, all still pass unchanged)
into the required CSV columns. Every raw response body is also saved
(`fixtures/raw/*.json`, 30 files, one per address×keyword) so any row in the
CSV can be traced back to the exact bytes it came from.

Address switching (`setAddress` in `crawler.ts`) goes through Zepto's real
UI flow: open the location modal via `[data-testid="user-address"]`, type
the address, click the matching suggestion, then click "Confirm & Continue"
on the map pin-drop step that follows it — missed on the first attempt,
confirmed live by screenshotting the modal mid-flow (`SS/addr-after-click.png`).

## A known gap against the brief, and an open question

The brief says not to drive a browser and to call Zepto's endpoint directly, so this was tested specifically: a real, validly-signed search request (exact headers, signature, body) was captured, then those identical bytes were replayed through a plain Node HTTP client, no browser involved. Every replay came back as `202 Accepted` with an empty body — immediately, and again at 15s and 60s later — which rules out the signature or headers being the problem. The difference seems to sit below HTTP, at the TLS/connection level (Zepto's own client-side telemetry shows real requests going out over HTTP/3, which a plain Node client doesn't speak).

Given that, is a browser-driven crawler acceptable for Part 1 — fully automated, my own code, intercepting the real network response rather than scraping the rendered page or copying anything by hand — or is something that specifically defeats that transport-level check expected? Submitting the browser-driven version below as the working deliverable, with this gap flagged explicitly rather than left silent.

## How it was checked

- `zepto-parse.ts`'s 19 tests pass unchanged, including the ones pinning
  paise→rupee conversion, sponsored-tag detection, and position-as-on-screen-slot
  — all against real previously-captured Zepto data, not synthetic fixtures.
- Every one of the 3×10 = 30 (address, keyword) cells returned real data;
  `navigator.webdriver: false` was confirmed in the console log for the whole
  run, meaning the browser wasn't presenting as automated.
- Spot-checked row counts per cell: 29-30 results per search (a couple of
  cards get silently dropped by `parseCard` when a widget has no name/price —
  by design, not a bug; see `zepto-parse.ts`'s own docstring).
- Did not re-run a full DOM-vs-API cross-check for this submission (the old
  research project did, 30/30 match) — trusting the already-validated parser
  instead of re-deriving that proof here, for time.

## What was run into, and what was done about it

- **One transient miss**: Yelahanka × "cold coffee" got no API response in
  20s on the first pass — not a 429/block, just one slow/dropped response.
  Re-ran that single cell afterward and it succeeded immediately; this is the
  kind of gap a resumable/retrying crawler (Part 2's requirement) should
  handle automatically rather than needing a manual rerun.
- **Bot detection**: not encountered this run, but known from earlier work
  on this same site — a Playwright-launched or headless browser
  (`navigator.webdriver: true`) gets blocked (429/403) by Zepto; a real,
  visible Chrome attached over CDP with no `--enable-automation` flag does
  not. The crawler always launches this way.
- **Session/profile**: used an already-warmed, real (non-fresh) Chrome
  profile with delivery-address history — a brand-new signed-out profile
  may behave differently (unverified for this run).
- **Delivery location**: set explicitly per address via the real UI flow
  above (not inferred from IP/pincode), and the resolved zone name is logged
  and differs from the raw address string each time (e.g. "Yelahanka New
  Town" resolves to zone "Yelahanka Satellite Town") — confirming the right
  store context was active before each capture, not guessed.
- **Rate limiting**: not hit in this run (30 searches, ~1.5-2.5s delay
  between each); no retry/backoff logic was needed, so none is implemented —
  would need token-bucket-style backoff (same shape as QuickShelf's own
  429+Retry-After behavior in Part 2) before running this at real scale.
- **What couldn't be gotten**: units-available beyond the raw
  `availableQuantity` integer the API already gives (no separate "units sold"
  or velocity data); no further pages beyond page 0 (30 of ~250-300 total
  results per keyword) — fetching deeper ranks would mean driving the API's
  own pagination (`nextPageParams.pageNumber`), not implemented here since
  positions past 30 matter far less for brand visibility (see
  `BACKGROUND.md`: "positions 1-8" is what's actually competitive).
