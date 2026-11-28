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

---

## Part 2, Piece 2 — Storage (Tier B, promotion pipeline, coverage table)

**Built, but NOT done — there's a real problem, not just more work left.**

What got built: a "promotion pipeline" that takes every raw page the crawler fetched (already stored as Tier A — the untrusted staging layer), runs it through the quality and anomaly checks, and only writes it into Tier B (the trusted table the actual page will read from) if it passes. Also built: a "coverage table" that tracks, per search, how many days in a row it's failed to get trustworthy data — this is what would eventually trigger an admin alert. Also wired up: the confidence-meter functions from earlier now actually read real captured data instead of hand-written test fixtures.

**The headline problem, found and independently double-checked (not just trusted from the build session's report):** when this ran against the real 5712-row database from the live crawl, **43% of all successfully-fetched pages got rejected** by the price-anomaly check — which was supposed to catch fake/corrupted prices, not real ones. I checked this myself directly against the database rather than taking it on faith: queried it, and separately hand-traced one real product's price across all 14 days to see the mechanism directly — found days where that specific product's price hadn't even changed, and the page still got rejected, because a *different* product on that same 8-item page got flagged and dragged the whole page down with it.

Why this matters: on this mock, prices are never actually corrupted — they're always either the normal price or one of three realistic discounts (85%, 90%, or 95% of normal). There's no fake data for this check to be catching. So a 43% rejection rate means the check itself has a flaw, not that it found something real. The likely cause: the system was told (correctly, per an earlier decision) to never let a rejected price pollute a product's own price history — but that rule has a side effect: a history that only ever contains "approved" prices gradually narrows to look artificially stable, so a perfectly normal, real discount eventually looks "too different from normal" and gets wrongly flagged. It's a feedback loop, not a one-time bug.

This is now a decision sitting with you, not something I'm picking on my own — there are a few different ways to fix it, each with a real tradeoff, and I've laid them out for you to choose from rather than just picking one myself.

Also found and fixed along the way: a real bug in the coverage/alert-tracking logic itself (unrelated to the price issue) that could have let a broken search's failure streak get silently erased by an unrelated success on the same day — fixed before this report, verified by running the whole pipeline twice and confirming it gives the same answer both times.

**Still not built, flagged honestly rather than assumed done:** nothing actually sends an admin a notification yet — the coverage table exists and tracks the right numbers, but nothing reads it and pings anyone. And the "if multiple pages are missing, show lower confidence for the whole search" idea isn't wired up yet either — that most likely belongs to the actual page (piece 4), which doesn't exist yet.

**Measured, to settle the question with real numbers instead of a guess:** tried several ways of fixing the price check against the real 14-day data and measured how many real (known-legitimate) prices each one would wrongly flag:
- What's running now: wrongly flags ~44% of pages.
- Letting more real prices into a product's price history, instead of only "approved" ones: drops it to ~19%.
- Same idea, but only trusting a product's history once we've seen it at least 8 times: drops it further to ~8%.
- A completely different idea — every item already comes with its own "normal full price" (MRP) attached, so just check "is this price somewhere between zero and its own MRP," no history needed at all: **wrongly flags 0% of pages. Exactly zero.**

That's a clean result, but it comes with an honest caveat: hitting exactly 0% doesn't prove this new check is smart — it proves this specific mock never contains a genuinely fake price for it to catch. The simple "is it within normal range" check would also correctly let through a price that's wrong in a quieter way (say, a real bug that overcharges by double but still happens to look plausible) — it's a safety net for obviously broken prices, not a lie detector for subtle ones.

**What actually got decided and built:** both checks run, in order, and both still block — the "is price between zero and its own MRP" check runs first as a fast, always-on floor, and the smarter-but-narrower statistical check runs second behind it, now fed by a fixed history (every real price counts, not just "approved" ones, and it waits until it's seen a product's price at least 8 times before trusting its own judgment). A second real bug got caught and fixed along the way: the history was briefly leaking a different search's same-day price into a product's history by accident, due to database ordering — fixed so results no longer depend on the order things happened to get crawled in.

**Final, independently verified result: 7.93% of real pages still get wrongly rejected** (down from 44%). That's the number you chose to accept by picking "both, layered" instead of making the statistical check non-blocking — a real, deliberate tradeoff: a bit of real data still gets wrongly blocked, in exchange for keeping a genuine "something looks statistically unusual" signal alive for a real production system. **Piece 2 (Storage) is now complete.**

---

## Part 2, Piece 5 — Ask-box (architecture proposed, nothing built yet)

A separate session worked out a full design for the AI chat assistant the brief asks for — the thing a brand manager could type a question into and get an answer with receipts. Nothing is built yet; this was purely a "how would we build this" conversation, reviewed with a stronger second opinion (`advisor`) along the way, and it changed the design on the most important point (see below).

**The core idea, in plain terms:** the chat assistant is never allowed to just make up a database query on the fly. Instead, it can only ever call a small, fixed set of specific lookup functions (visibility trend, stock events, anomaly events, etc.) — so it's structurally impossible for it to invent a question it can't actually answer safely. All the real math (trends, totals) happens in plain code, never inside the AI's own "thinking" — so its answer is always just narrating a number that was already computed correctly, not doing arithmetic itself.

**The trickiest part — proving an answer is actually right, not just confident-sounding:** the first idea (have the AI say "here's my source" alongside its answer) got rejected after review, because an AI can make up a fake-looking source just as easily as a fake answer — asking it to grade its own honesty proves nothing. The actual design: the system itself tags every real piece of data before the AI ever sees it, and afterward, automatically double-checks that every number and every citation in the AI's answer traces back to real tagged data from that exact conversation — not trusted on the AI's word. If that check fails, the answer gets shown as "unverified" instead of being presented as reliable.

Five real open decisions are waiting on you before any of this gets built — covered separately in chat.

---

*(Updated as new files get built. If something here looks stale compared to the actual code, trust the code and tell me — this file is a summary, not the source of truth.)*
