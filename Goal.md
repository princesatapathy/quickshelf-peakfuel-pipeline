# Goal — requirements for this take-home

Consolidated from `brief.md`, `BACKGROUND.md`, and `QUICKSHELF_API.md`. This file states what's required and why it counts as "done" — not how it's being built (`architecture.md`) and not what's already been decided (`decision.md`).

## Context

Netr — Founding Engineer take-home. 4 days. Any AI tools allowed, but the chat logs must be sent along with the work.

## Part 1 requirements — "Get the data"

- Pick one brand on Zepto. Collect Zepto's real search results for:
  - **3 Bengaluru addresses**: Koramangala 5th Block (560095), Whitefield/ITPL Main Road (560066), Yelahanka New Town (560064).
  - **10 keywords**: protein bar, peanut butter, greek yogurt, cold coffee, energy drink, dark chocolate, muesli, ice cream, chips, paneer.
- **Explicit method constraint**: *"Don't just drive a real browser. Find the endpoints the platform itself calls, and call them directly."* Any account, any number of requests. The code must be the thing pulling the data — not data copied by hand.
- **Deliverables:**
  1. A CSV with exactly these columns: `locality, keyword, position, product, brand, sponsored (yes/no), price, in stock, units available (if findable), store_id, crawled_at`.
  2. The code, plus a few of the raw responses saved.
  3. A half-page: how the data was collected, and how it was checked to be right.
- **Plus points** (explicitly invited, not required): build it the way a real daily crawl would run; in the half-page, say what was run into and what was done about it — rate limits/retries, logins/sessions, bot checks, setting the delivery location — and say what couldn't be gotten, and why.

## Part 2 requirements — "Build the pipeline, end to end"

Target platform: `quickshelf_mock.py` (local, `python quickshelf_mock.py`, Python 3.10+, no installs), API per `QUICKSHELF_API.md`. 14 days of data, a set of stores across two cities, for brand **Peakfuel**. *"It misbehaves the way real platforms do."*

Five pieces, each feeding the next, each with its own done-criterion stated in the brief:

1. **Crawler.** Get all the data. **Must be resumable**: if stopped halfway and restarted, it must carry on from where it stopped — not restart from scratch, not silently skip remaining work.
2. **Storage.** Put the crawl somewhere the rest of the system reads from. Choice of what/how is open.
3. **Checks.** Before anything is shown: decide whether the data can be trusted, and **say what was and wasn't measured** — not just filter silently.
4. **The page.** One page, opened every morning by a brand manager. Must answer what `BACKGROUND.md` says they actually ask: visibility trend, where ground was lost, whether a drop is competitor/ads/stock-driven, anything out of stock that shouldn't be. Owned vs. rented (organic vs. sponsored) visibility kept separate, not combined into one number. Big-volume keywords weighted more than small ones in any summary number. A number that wasn't really measured must never be shown as zero.
5. **Ask-box.** An AI chat assistant on the page, answering plain-English questions (e.g. "how did we do on protein bar this week?") from the stored data. Must show **how its answers are known to be right** — not just produce an answer.

**Open choices** (brief says so explicitly): any stack, any AI model (key read from an environment variable, so it can be run with a different one), and how each piece is built is up to the builder — *"We care as much about the choices you make, and why, as about the code."*

## Submission requirements

- Part 1: the CSV, the code, the half-page.
- Part 2: a repo or zip that **runs with the commands stated in its own README**.
- A README covering, specifically:
  1. How to run it.
  2. The main choices made, and why.
  3. What was deliberately left out.
  4. What would change to run this nightly for **40 stores × 150 keywords × 4 times a day**.
  5. Where the builder disagreed with the AI's code.
- The full AI chat logs.
- Sent as a reply with a link (GitHub, or a Drive zip shared with `jai@trynetr.com`).

## Grading criteria — what happens after submission

Stated directly in the brief: *"We run your code, kill and restart your crawler, and ask your ask-box our own questions."* This means:
- The crawler's resumability (piece 1) will actually be tested by killing it mid-run, not just claimed.
- The ask-box will be asked questions the builder didn't choose, not just the demo questions.
- The whole repo must run on a machine that isn't this one, from the README's own commands.
- Shortlisted candidates get a 30-minute call with Jai, including a short live build on screen share — meaning the reasoning behind the choices needs to be explainable live, not just written down.

## Explicitly out of scope / not required

- No mandated stack, language, or AI model for Part 2.
- No mandated storage engine (SQL, NoSQL, flat files — all open).
- No requirement to productionize beyond what answers the README's "40 stores × 150 keywords × 4× daily" question in writing — that's a design-answer requirement, not a requirement to actually build and run at that scale.
- Part 1 has no resumability requirement (that's stated only for Part 2's crawler).
