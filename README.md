# QuickShelf × Peakfuel pipeline — Netr take-home

A crawler → storage → checks → dashboard → ask-box pipeline for tracking Peakfuel's visibility on QuickShelf (Part 2), plus a standalone Zepto crawler (Part 1).

**Current branch state:** everything below is merged into `main` — clone and checkout `main`, not a feature branch.

## 1. How to run it

### Part 1 — Zepto crawler

```powershell
cd part1
pnpm install
pnpm test                    # 19/19 parser unit tests against real captured fixtures
```

Live crawl needs a real Chrome profile already logged into Zepto with a delivery address set (see `part1/HOW_TO_VERIFY.md`), then:

```powershell
pnpm exec tsx crawler.ts
```

Output: `part1/out/zepto-results.csv`. Raw responses saved to `part1/fixtures/raw/`.

### Part 2 — QuickShelf pipeline

Needs: Node 20+, `pnpm`, Python 3.10+ (for the mock platform), Docker (for Redis).

```powershell
# 1. Start the mock platform (separate terminal, stays running). Default port
#    is 8765 (quickshelf_mock.py --port <n> to change it); the crawler reads
#    this back via QUICKSHELF_BASE_URL (optional, defaults to
#    http://127.0.0.1:8765 — only set it if you changed the mock's port).
python quickshelf_mock.py

# 2. Start Redis (separate terminal, stays running). If you already have a
#    container on 6379 from earlier work, stop/rename it first or this fails
#    with "port is already allocated".
docker run -p 6379:6379 redis

# 3. Install and test
cd part2
pnpm install
# On a genuinely fresh machine this may exit 1 with ERR_PNPM_IGNORED_BUILDS
# (a native-build approval prompt pnpm skips non-interactively) — node_modules
# still gets fully populated despite the nonzero exit. Run this once if it
# happens, then re-run `pnpm install`. Confirmed live on a second fresh
# worktree on 30 Nov: `pnpm approve-builds` needs a real interactive
# terminal (a TTY) -- it fails if run non-interactively (piped, scripted,
# or from an automation tool with no TTY attached). Run it from an actual
# terminal prompt, not from a script:
pnpm approve-builds
pnpm test                    # unit tests, no Docker/mock needed
pnpm test:redis              # needs Redis running

# 4. Crawl (resumable — kill and rerun any time, it picks up where it left off)
pnpm run crawl

# 5. Promote crawled data through the quality/anomaly checks into the trusted store
pnpm run promote

# 6. Serve the dashboard
$env:CAPTURES_DB_PATH = "<absolute path to part2/captures.db>"
# PAGE_PORT is optional, defaults to 8787 — only set it if that port is taken
pnpm run page
# open http://127.0.0.1:8787/ (or your PAGE_PORT)
```

### Ask-box (piece 5)

Needs two model API keys, both free-tier:

Both keys are required at once in the **same terminal** that runs the command below — a separate terminal (e.g. the one running `pnpm run page`) does not inherit these, and the call fails with an unhelpful error if `CAPTURES_DB_PATH` isn't also set in this same shell:

```powershell
$env:GEMINI_API_KEY = "<your key>"
$env:GROQ_API_KEY = "<your key>"
$env:CAPTURES_DB_PATH = "<absolute path to part2/captures.db>"
```

```powershell
cd part2
node --import tsx -e "
import('./src/ask-box.ts').then(async ({ answerAskBoxQuestion }) => {
  const { createLiveAskBoxDependencies } = await import('./src/ask-box-deps.ts');
  const result = await answerAskBoxQuestion(
    'How did we do on protein bar this week?',
    createLiveAskBoxDependencies(process.env.CAPTURES_DB_PATH),
  );
  console.log(result.verificationLabel, result.answerText);
});
"
```

`createLiveAskBoxDependencies` is the real production wiring (`ask-box-deps.ts`): Gemini is the primary answerer; any Gemini failure (quota, timeout, outage) automatically falls back to a Groq model for that turn; the judge is always a second, distinct Groq model, independent of which model actually answered. The ask-box answers questions from Tier B data via 6 read-only tools, with a server-side citation check (zero tolerance for fabrication) and the judge re-deriving figures blind to the answerer's work as a cross-check. See `decision.md` §23-26 for the full design, including two real bugs found only through live testing: a hung Gemini call with no timeout (fixed — both clients now timeout and let the fallback take over), and a Groq token-budget limit hit on a real question (fixed — tool output capped with a disclosed count, older tool-call history compacted out of the prompt).

**Real, important limitation, accepted knowingly, not fixed:** Gemini's free tier caps at **20 requests/day total** for the model this project defaults to — hit and exhausted during this project's own testing. The fallback to Groq handles this automatically now (built after the limitation was found): a quota-exhausted Gemini is answered by Groq instead, as long as Groq itself responds (see the live-testing notes below). **Decision: submitted as-is on the free tier** — upgrading is a config change (swap `GEMINI_MODEL_ID`/billing on the same key), not a code change.

**Known, accepted gap, not a bug:** a question correctly refused as out-of-scope (e.g. an untracked keyword) cites zero rows and is labeled "fully verified" — reads backwards next to a refusal, but the refusal's content is itself trustworthy, so this is left alone. **Fixed separately:** a genuine non-answer (the model gives up after exhausting its tool-call budget) used to get the same "fully verified" label on zero citations — that case now resolves to "inconclusive" instead, never the highest-confidence badge on a non-answer.

**Bring your own key.** The keys are read from `GEMINI_API_KEY` and `GROQ_API_KEY`, so this runs with your own Gemini and Groq keys, no code change. No key is shipped in the repo. Models can be changed the same way: `GEMINI_MODEL_ID` (primary answerer), `ASK_BOX_ANSWERER_MODEL` (Groq fallback answerer) and `ASK_BOX_JUDGE_MODEL` (Groq judge). A key from another provider, such as OpenRouter, will **not** work without a code change: each SDK calls its own provider's API.

**What live testing on 29 Nov found, and the real fix on 30 Nov.** `describeDataset`'s own docstring promised "the dataset's actual day coverage"; the code never returned any days. The system prompt had no way to tell the model which real dates exist in this fixed, historical dataset, so a time phrase like "this week" was judged against the real calendar date, which never overlaps the dataset's actual range. That's why "How did we do on protein bar this week?" came back "no visibility data" on 29 Nov, wrongly labeled "fully verified" (the citations genuinely resolved to real, empty-value rows for the wrong date range — Check A had nothing to catch there, since the model never typed an uncited number).

Fixed on 30 Nov: `describeDataset` now returns `days` (the real promoted days, ascending), and both system prompts tell the model to anchor "today"/"this week" to the last entry in `days`, not the real calendar date. Live-verified against the real `captures.db`: the same question now returns the correct date range (2026-11-08 to 2026-11-14) with real figures, labeled "unverified" rather than "fully verified" (Check A correctly caught the model also restating a cited number in prose — a real citation-discipline slip, not a verification bug).

**Still a real, live risk, not fixed:** Groq (the fallback answerer, and always the judge) has its own 25 s timeout per call, and this project's heavy testing has repeatedly hit real Groq slowness tonight — one live run took several minutes working through repeated timeouts before returning "assistant unavailable". If Groq is slow or rate-limited when this is graded, a question can come back unavailable rather than answered.

## 2. Main choices, and why

- **SQLite, two-tier (Tier A raw / Tier B verified), not Postgres+staging.** The brief's actual volume (~6,000 requests over 14 days) doesn't need more than a single file; a quality gate before promotion does the same job as a staging/production table swap.
- **BullMQ+Redis for crawl dispatch only, not for resumability.** Resumability rests entirely on SQLite's own `getSkipSet()`, recomputed fresh from captured data on every startup — the job queue gets wiped and rebuilt every run, so even if Redis loses all state, nothing about resuming correctly depends on it. Verified directly: killed the crawler mid-run, restarted, diffed before/after — zero re-fetches, zero losses.
- **Price-anomaly check: a layered gate, not a single threshold.** Measured first: the original z-score-only check wrongly rejected 43.2% of real, legitimate prices (a history-narrowing feedback loop — a history that only ever contains "approved" prices gets artificially tight, so real discounts eventually look impossible). Fixed with an MRP-bounds sanity check (catches real corruption, 0% false positives) running ahead of a tuned version of the original z-score check (real anomaly detection, now fed from every real price instead of only confirmed ones). Final residual: 7.93%, still 100% false positives by construction on this mock (it has no genuine price corruption to catch) — an accepted tradeoff for keeping a real anomaly signal, not a bug.
- **`composition-anomaly.ts` replaced for competitor detection.** Measured: 16.5% false-flag rate, 98.4% of flags outside the real competitor-push window — a rolling z-score on a naturally noisy small sample. Replaced with `detectSustainedSponsoredDominance` (a brand holding most/all sponsored slots for several consecutive days) — verified against the real competitor-push event with no blind spot.
- **Last Known Good + confidence meter, at page granularity, never cell granularity.** If today's real data is missing, show the most recent real day's data instead of a blank, with an honestly decaying confidence label — a cell's confidence is the *minimum* across its pages, never an average, so one broken page can't hide behind good ones.
- **Two AI providers for the ask-box, not one.** Budget constraint, not a design preference: Gemini generates answers, Groq is an independent judge. No generic multi-provider abstraction — two concrete integrations, since nothing calls for more flexibility than that.
- **Citation-based verification is mechanical, not another AI call asked to grade itself.** The model can only ever cite server-stamped data it was actually given this turn; a citation that doesn't resolve, or a bare number written with no citation at all, fails the check outright. A second model re-deriving the same figures independently (blind to the first model's work) is what the brief's "how do you know this is right" requirement is actually answered by.
- **TDD with real data verification throughout, not just synthetic fixtures.** Every anomaly threshold and cause-attribution rule was checked against the mock's actual 14-day grid before being trusted, not assumed correct from the test cases alone — this is what caught the price-anomaly and composition-anomaly problems above, both of which had fully green test suites before the real-data check exposed them.

## 3. What was deliberately left out

- **Stock-flip tracking** (full transition history) — partially subsumed by the dashboard's own stockout detection (`resolveDailyStockStatus`/`detectSustainedStockout`), not built as its own standalone feature.
- **Integrity/re-fetch check** (comparing Tier A vs Tier B for drift) — the mock's price mechanics were checked directly: every real price is legitimate by construction, so this check would have nothing real to catch. Logged as a design answer, not built.
- **Drift/staleness detector** — approved as production-only; this mock's seed has no intra-day clock, so it has nothing to detect here either. Documented for the scale-up answer below, not built as code.
- **Per-cell Last-Known-Good wiring in the live dashboard module.** The dashboard currently uses a simpler aggregate-level "exclude unmeasured days, weight the rest" approach (`measuredWeightFraction`) rather than wiring in the existing per-cell confidence-meter functions. Flagged as an open design question in `BACKLOG.md`, not resolved.
- **A human-review step for the ask-box's verification judge.** The judge (Groq) is fully automated — if it disagrees with the answering model by more than 10%, that's handled the same way a citation failure is (regenerate once, then decline), no escalation queue.

## 4. What would change to run this nightly at 40 stores × 150 keywords × 4×/day

At that scale the request volume is roughly 25x this take-home's grid (≈150,000+ requests/day vs. ~6,000 over 14 days total here). Concretely:

- **BullMQ/Redis's dispatch role, already built, now actually earns its place.** At this take-home's scale it was arguably more overhead than benefit (logged honestly in `decision.md` §20); at 40×150×4 the job-queue/retry/backoff machinery is doing real work managing real concurrency and real failure rates, not insurance against a volume that never materializes.
- **The rate limiter needs to be store-aware, not global.** A single 12/s token bucket across the whole crawl was fine for one store at a time; at this scale, each store (or small group of stores) likely needs its own bucket so one slow/rate-limited store doesn't starve the rest.
- **The coverage/alerting table becomes load-bearing, not a nice-to-have.** At small scale a human can eyeball which cells are stuck; at 6,000 cells (40×150), only an automated alert on sustained failure streaks catches a stuck cell before a brand manager notices a gap.
- **The dashboard's per-request DB queries need to stay batched.** Already hit this at small scale (a real N+1-style bug made the page take minutes before being fixed to bulk-load once) — at 40×150 scale, anything less than fully batched reads would make the page unusably slow.
- **The price/composition anomaly thresholds need re-validating against real distributions at this volume**, not re-used from a 14-day/40-store calibration — more data changes what "statistically unusual" should mean.
- **The ask-box's answer cache matters more, not less** — at higher traffic (more brand managers, more questions), the same-question-twice case that the cache already handles becomes the common case, not the edge case.

## 5. Where the builder disagreed with the AI's code

- **Kept BullMQ/Redis for crawl dispatch after the AI recommended dropping it** (original volume-based argument: ~6,000 requests over 14 days doesn't need a distributed queue). Reinstated by explicit user override — logged in `decision.md` §16, with the honest tradeoff ("would you build it this way again? probably not, for this take-home specifically") written into the README answer above rather than hidden.
- **Chose "both checks block" over the AI's recommendation to demote one to a non-blocking flag** for the price-anomaly fix. The AI's measured recommendation was: MRP-bounds check blocks, the z-score check only flags (0% rejection either way). The user explicitly chose to keep both as hard gates instead, accepting a 7.93% residual false-rejection rate in exchange for keeping a real anomaly-detection gate, not just a signal.
- **Kept the competitor-push-beats-stockout cause-attribution priority** after a real conflict was found against `BACKGROUND.md`'s own "check stock before blaming competition" instruction (a real stockout and a real competitor push happened to start on the same day, same city, in this data). The AI flagged the conflict and recommended flipping the priority to match the brief's literal wording; the user chose to leave the existing priority as-is, logged as a deliberate, documented tradeoff rather than a bug.
- **Deferred renaming two git branches that carry an AI-tool-generated "claude/" prefix**, despite the project's own no-AI-attribution standard for everything else (commit messages, PR bodies) — a known inconsistency, left for the user to resolve before final submission if it matters.

## Full reasoning, for everything above and more

`decision.md` is the complete, numbered decision log for this project (25+ entries), written as each choice was made, including every real bug found via measurement against real data (not just passing test suites), every threshold chosen and why, and every place a design got revised mid-build after a real-data check contradicted an assumption. `BACKLOG.md` tracks what's decided but not built. `architecture.md` describes each of the 5 pieces as designed. The full AI chat logs are included separately per the brief's submission requirement.
