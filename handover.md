# Handover — Part 2 piece 4 (the page), worktree `part2-page-a268bb`

Written because usage/context is tight. Read this before re-reading the whole session.

## Where things stand right now

- **Scope was cut back deliberately.** This worktree used to have 5 extra pure-function
  modules (`stock-alerts.ts`, `competitor-onset.ts`, `ground-lost.ts`, `drop-attribution.ts`,
  `headline.ts`) computing stockout/competitor/ground-lost/headline logic. The orchestrator
  ruled that the parallel session's shared metric module (`visibility-metrics.ts`, in the main
  checkout, status "proposed, nothing built yet" as of this writing) owns all of that — so
  those 5 modules were **deleted** to avoid computing the same thing twice. Don't rebuild them
  here unless the orchestrator says the other session's module isn't happening.
- **What's left in this worktree is pure rendering + real Tier B reads for display-day/coverage
  only.** `page-view-model.ts` reads real `displayDay` and `coverage` from `getAllPageOutcomes()`
  (page 1 only, S07/S03 canonicalized); everything else (visibility trend, owned/rented split,
  ground-lost deltas) comes from `metrics-stub.ts`, clearly marked with a `*`/purple style at
  render time so it's never mistaken for real data. The "competitor activity / stockouts /
  headline" section is a one-line "pending the shared metric module" placeholder, not
  duplicated logic.
- **89/89 tests green** (confidence-meter, tier-b-store, anomaly checks, crawler/storage
  pieces — all pre-existing, untouched). Committed as `64339d1` and before.
- **The page runs and renders correctly right now.** `CAPTURES_DB_PATH="D:/Work/Assignment/part2/captures.db" PAGE_PORT=8787 pnpm run page` (from `part2/`), then open `http://127.0.0.1:8787/`.
  Don't leave the server running after checking it — it holds a read handle on the live
  `captures.db` the other session may be writing to. Find and kill it: `netstat -ano | grep 8787`
  then `taskkill //F //PID <pid>`.

## Concrete next step

1. Check the main checkout's `Chatlog.md` ("Piece 4 — the page" section) for whether
   `visibility-metrics.ts` has actually been built yet (it wasn't, last checked).
2. If it has landed: replace `metrics-stub.ts`'s functions in `page-view-model.ts` with real
   calls into `visibility-metrics.ts` + its `report-data.ts` wiring. `render-page.ts` shouldn't
   need to change shape-wise if the stub's field names were aligned correctly
   (`organicShare`/`sponsoredShare` already match their proposed `VisibilityTrendPoint`).
3. If it hasn't landed: nothing to do here yet except wait, or ping the orchestrator.

## Open/unfinished

- **Figma design-tool** (`D:\Personal\design-tool`, read its own `CLAUDE.md` first): the bridge
  server is running (confirmed live), but Figma desktop with the "design-tool bridge" plugin
  open is not connected — that one step needs the user, not something this session can do.
  Not blocking the rendering work.
- **Deadline is tonight (2026-11-28) or 2026-11-30 11:59PM at the latest** — confirm with the
  user/orchestrator which, if that's still unresolved.
- Piece 5 (ask-box) is entirely separate sessions' work, not touched here.
- The `README.md` at the repo root (not yet written, as far as this worktree knows) will need:
  how to run the page (`CAPTURES_DB_PATH` + `pnpm run page`), and the "what I'd change at
  40 stores × 150 keywords × 4×/day" answer for piece 4 specifically — worth writing once the
  real metric module is wired in, not before (numbers will change).
