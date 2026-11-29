# How to verify Part 1's data yourself (Network tab walkthrough)

This is not "trust me" — here's exactly how to re-check any row in
`out/zepto-results.csv` against the real Zepto site in your own browser.

## Proof screenshot

[SS/proof-live-search-page.png](SS/proof-live-search-page.png) — live Zepto
search results for "protein bar" at the Yelahanka address, captured during
this session. Compare it to the CSV:

| CSV position | CSV product | CSV price | On screen (same slot) |
|---|---|---|---|
| 0 | RiteBite Max Protein 10g Protein Bar Choco Almond | ₹78 | ✅ same product, ₹78 |
| 1 | Yoga Bar 20g Protein Power Up Bar, Choco Peanut Butter | ₹110 | ✅ same, ₹110 |
| 2 | SuperYou 10g Protein Wafer Bar - Chocolate | ₹58 | ✅ same, ₹58 |
| 3 | Avvatar Protein Wafer Bar \| Coffee Flavour | ₹78 | ✅ same, ₹78 |
| 4 | RiteBite Max Protein 10g Protein Bar Choco Berry | ₹78 | ✅ same, ₹78 |
| 5 | RiteBite Max Protein 10g Protein Bar Choco Almond Combo | ₹154 | ✅ same, ₹154 |

Row order in the CSV = left-to-right, top-to-bottom slot order on screen,
exactly. This is `grep "Yelahanka" out/zepto-results.csv | grep "protein bar"`
vs. the screenshot, position for position.

## Do it yourself, from scratch

1. Open **zepto.com** in a real Chrome window (not a private/incognito tab —
   some sites behave differently; this project found no evidence Zepto does,
   but use a normal window to match what was tested here).
2. Press **F12** (or right-click → Inspect) to open DevTools, click the
   **Network** tab, and type `search` into the network filter box so you only
   see matching requests.
3. Set your delivery address (click the address text top-left, e.g.
   "Select Location" or whatever zone is currently shown, type an address,
   pick a suggestion, confirm the map pin screen that follows).
4. Type any of the 10 keywords (protein bar, peanut butter, greek yogurt,
   cold coffee, energy drink, dark chocolate, muesli, ice cream, chips,
   paneer) into Zepto's own search box and hit enter.
5. In the Network tab, look for a request named **`search`** with method
   **POST**, going to **`bff-gateway.zepto.com`**, full path
   `/user-search-service/api/v3/search`. It appears ~1-2 seconds after the
   page settles — not in the very first batch of requests.
6. Click it, open the **Response** (or **Preview**) tab. You'll see JSON with
   a top-level `layout` array. The actual product results are inside the
   widgets whose `widgetName` starts with `SEARCHED_PRODUCTS` — ignore
   `TOP_FILTERS`, `PCA_SPONSORED_BRANDS`, and
   `ORTHOGONAL_CROSS_SELL_WIDGET` (that last one deliberately isn't a search
   result, it's a recommendation rail — this project's parser skips it too).
7. Inside each result item: `productResponse.product.name`/`.brand`,
   `productResponse.discountedSellingPrice` and `.mrp` (**in paise — divide
   by 100 for rupees**, which is what the CSV's `price` column already did),
   `productResponse.availableQuantity` (int → CSV's `units_available`),
   `productResponse.outOfStock` (→ CSV's `in_stock`, inverted),
   `productResponse.storeId` (→ CSV's `store_id`), and a
   `productResponse.meta.tagsV2` entry with `tagType: "SPONSORED"` marks a
   paid slot (→ CSV's `sponsored`). The item's `position` field is its
   on-screen slot, 0-indexed, matching the CSV's `position` column directly.
8. Compare field-by-field against any row in `out/zepto-results.csv` for the
   same locality/keyword you just searched (your results will differ from
   the CSV's if run at a different time — prices/stock/rank genuinely change
   — but the *shape* and *field meanings* should match exactly).

## What the crawler automates, that you just did by hand

`crawler.ts` does steps 1-7 programmatically: drives a real (non-headless,
CDP-attached) Chrome instead of your own, so the exact same request fires and
gets intercepted (`page.waitForResponse`) instead of read off the Network
panel by eye; `zepto-parse.ts` does the field extraction in step 7 (pure
functions, 19 unit tests, unchanged from an earlier validated project — see
`REFERENCE_prior_pipeline.md` in the parent folder). Every raw response body
is also saved verbatim to `fixtures/raw/<locality>__<keyword>.json` — open
any of those directly and it's the exact same JSON you'd see in DevTools'
Response tab for that search, byte for byte.

## If something looks wrong

- If the Network tab shows a **different path** than
  `/user-search-service/api/v3/search` — the endpoint may have moved since
  this was built (it did once before, see `REFERENCE_prior_pipeline.md` §1).
  The CSV would then reflect the old, no-longer-current endpoint.
- If you get a **429** or a block/challenge page instead of real results —
  that's the bot-detection behavior noted in the half-page; try a real,
  normal (non-automated) browser, not an incognito/headless one.
- Numbers (price, stock, rank) legitimately drift between captures — Zepto
  is a live, constantly-changing site. A mismatch in exact numbers isn't a
  bug; a mismatch in *field meaning* (e.g. price not actually being in
  paise) would be.
