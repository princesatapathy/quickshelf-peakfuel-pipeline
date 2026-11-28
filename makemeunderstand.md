# Make Me Understand — plain-English build log

This file exists so you don't have to read code or the other session's transcript to know what's been built. I (this session) write an entry here every time a new file gets built or a meaningful milestone happens — not the build session, me watching it. Newest at the bottom. Each entry: what the file does, in plain words, why it exists, and what "it works" means for it.

---

## Part 2, Piece 1 — the crawler

### `quickshelf-parser.ts`
Takes QuickShelf's raw search-result JSON and turns it into a clean, predictable shape your code can trust. QuickShelf's `position` field is already 1-indexed (same as "1st place" in normal speech) — unlike Zepto's API from Part 1, which starts counting at 0. The parser doesn't renumber anything; it passes fields through as-is and just gives them consistent names. Also handles the "soft failure" case: a response that looks like a success (`200 OK`) but is secretly missing data (no `total` field) — the parser catches that so it doesn't get treated as a good capture.

### `work-queue.ts`
Given "here's everything already captured" (from SQLite) and "here's everything we need," returns only the work that's left. This is the heart of resumability — it's why restarting the crawler doesn't redo work it already finished.

### `failure-classifier.ts`
Looks at an HTTP response and decides what kind of failure it is: a `429` (rate-limited, retry later), a `500` (server broke, retry), a `502` on specifically day-boundary requests (QuickShelf's scripted "bad day" quirk), or a soft-failure (200 but broken body). Different failure types get retried differently.

### `retry-policy.ts`
Given a failure type and how many times we've already retried, decides: retry again, or give up (cap = 3 tries).

### `capture-store.ts`
The SQLite layer. Every attempt at fetching a page gets written here — success, dead (gave up), or failed (retrying). `getSkipSet()` reads this table and tells the crawler "these are already done, don't redo them." This is the actual source of truth for resumability — not Redis, not BullMQ, SQLite. Uses `INSERT OR IGNORE` so writing the same thing twice never creates a duplicate or crashes.

### BullMQ + Redis dispatch layer (`crawl-dispatch.ts`)
This is just the job-queue/worker-pool layer sitting on top of SQLite — it decides which worker does which page next, not what's "done." On every startup, it wipes itself clean (`obliterateQueue()`) and gets rebuilt fresh from whatever SQLite says is left to do. So even if Redis crashed, lost data, or was never saved to disk, resumability doesn't break — it never depended on Redis remembering anything.
**Status: built, 4/4 tests passing against real Docker Redis.** Along the way, found and fixed a real Windows bug: killing the crawler with a plain stop command left a zombie child process alive in the background (because Windows doesn't kill child processes by default) — fixed by using `taskkill /F /T` (force-kill the whole process tree) instead.

### `rate-limiter.ts`
A token-bucket rate limiter — the crawler can only make 12 requests/second, with a 12-request burst allowance, shared across however many workers are running, so we don't hammer QuickShelf.
**Status: built, tests passing.**

### `quickshelf-client.ts`
The actual HTTP wrapper that talks to QuickShelf. Handles the 3 kinds of response: a normal 200 (pass the data through), a 429 (read how long to wait before retrying from the `Retry-After` header), and anything else like a 500 (just note the failure, don't try to parse a body that isn't there). Timeout set to 15 seconds — longer than QuickShelf's known worst-case slow-store delay (8s), so a slow-but-real response doesn't get wrongly treated as a failure.
**Status: built, tests passing.**

### `crawler-main.ts`
The actual wiring — not unit-tested on its own (same reasoning as Part 1: it just plugs together pieces that are already individually tested, so it gets proven by actually running it, not by more unit tests). What it does: checks QuickShelf is alive first (plus a 2s-timeout Redis ping, added after a real bug — see below); fetches the real list of stores/keywords from the live API (never hardcoded, because a previous mistake assumed the keyword list and got a real 400 error from the live site); builds the full list of (store × keyword × day × page) combinations that need fetching; asks SQLite what's already done; sends only what's left to the job queue; logs its own process ID right at startup (needed so the kill-and-restart test can target the right process).

**PIECE 1 (THE WHOLE CRAWLER) IS NOW DONE. Here's what that actually proved:**

- **A real concurrency bug was found and fixed** in `rate-limiter.ts`. The approved tests called it one at a time, so they passed — but the real crawler runs 8 workers at once, and they were racing for the same rate-limit token. First live run: **22% of all requests (1734 of 7847) came back 429** — not QuickShelf being strict, that was the crawler rate-limiting itself by mistake. Fixed by making the "take a token" step atomic. Re-ran: self-inflicted 429s dropped to **0.11% (7 of 6122)**. This is exactly the kind of bug a green test suite can hide — the tests were correct, just didn't test the realistic case (concurrent callers). One new regression test got added to catch it for good.
- **A second bug**: nothing checked whether Redis was actually running before starting — if it wasn't, the crawler would hang forever instead of failing with a clear error. Fixed with a 2-second timeout check at startup.
- **The actual resumability proof — the thing the brief grades on ("we run your code, kill and restart your crawler")**: the crawler was run against the live mock, killed outright mid-grid with a hard process-kill, and restarted. Checked directly, not just by eyeballing logs: every cell already done before the kill was confirmed to never get re-fetched after restart (zero overlap), and nothing in-flight got lost either. The full crawl grid finished 100% complete: **5712 rows — 5602 successful, 110 correctly given up on (dead), 0 stuck.**
- **A real Windows bug surfaced along the way**: killing the crawler process the normal way left an invisible orphaned child process still running in the background (Windows doesn't kill child processes by default) — this was happening silently and could have corrupted the resumability test if missed. Fixed by force-killing the whole process tree instead of just the one process.
- **Honest verdict on BullMQ/Redis** (asked for explicitly): it added real friction today — the zombie-process bug, a retry-counting quirk, and no built-in way to "retry without using up a retry" for rate-limit responses. Since the design already wipes Redis clean on every restart (so it holds zero state that matters), a simpler in-process queue would have done the same job without needing Docker at all. Kept BullMQ since it was already decided earlier, but logging the honest "wouldn't necessarily choose this again" answer for the README.

**Status: Piece 1 (the whole crawler) is complete and verified, including the kill/restart proof.**

---

## Part 2, Piece 3 — the checks (built out of order, before storage/page, because they're pure functions that don't need a live database)

### `confidence-meter.ts`
Decides, page by page, whether to show today's real data or yesterday's last-known-good data, and how confident to be about it. Checked at the page level, not the whole product list — e.g. if page 1 of a search result is fresh but page 2 is broken, page 1 shows live and page 2 falls back, each flagged separately. The "cell" (what's shown to a brand manager for one store+keyword) takes the worst confidence across its pages, never an average — one broken page should never get hidden by three good ones.
**Status: built, 10/10 tests passing.**

### `price-anomaly.ts`
Flags a price that's wildly outside a product's own price history (statistical cutoff, not a fixed percentage) — the "this number looks fake" check. Has a specific guard for products whose price never changes (history is flat) — normally that would divide by zero and crash or return garbage, so it falls back to a plain percentage check instead.

### `batch-anomaly.ts`
Flags a whole scrape batch as corrupted if an implausibly large share of products broke at once (e.g. suddenly everything is ₹0 or out of stock) — distinct from `price-anomaly.ts`, which looks at one product at a time. Specifically designed to NOT fire on a real business event like a sponsored-ad push that shifts many products' rank/sponsorship at once — that's a real pattern, not corruption.

### `composition-anomaly.ts`
Watches what share of sponsored ad slots each brand is winning, over time. Flags it when one brand's share jumps sharply above its own normal baseline — this is the "who's taking my ad slots" signal for the brand manager.
**Status (all three anomaly checks): built, 15/15 tests passing.**

---

*(Updated as new files get built. If something here looks stale compared to the actual code, trust the code and tell me — this file is a summary, not the source of truth.)*
