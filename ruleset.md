# Ruleset — operating rules for this project

Rules established during this session, on top of the global `~/.claude/CLAUDE.md` standards (YAGNI, DRY after 2nd duplication, Fail Fast, Simple First, delete aggressively, semantic naming). Project-specific; follow these for the rest of this take-home.

## Final acceptance (standing instruction, 2026-11-29)

- **Once the project is otherwise complete, do a full end-to-end check against the original spec** (`Goal.md`, `BACKGROUND.md`, `QUICKSHELF_API.md`) — not just "tests pass," but literally re-verifying each stated requirement is actually met. Collect real evidence (screenshots, real command output) for each, and report it back with the evidence shown, not just a verbal "it works."

## Verification

- **A green test suite is not proof something works — don't declare anything done on test results alone.** Standing instruction from 2026-11-29, stated explicitly after it had to be said twice. Tests check the code does what the test expected; they don't check the test expected the right thing, and this project has already found several real bugs (the rate-limiter concurrency bug, the price-anomaly history-poisoning bug, the Gemini role bug) that had fully green tests right up until a live/real check exposed them.
- **Take a screenshot (or equivalent real-output proof) whenever any piece of work — UI or not — is claimed done.** For a visual piece: an actual screenshot of it rendering/working live. For a non-visual piece: the real command's actual output (a live API response, a real query result), not a description of what it should produce. Same spirit as the project's existing SS/ screenshot convention, now explicit and mandatory for every session, every time something is reported as finished.

## Delegation

- **Standing instruction from 2026-11-29: all build/architect sessions report to the orchestrating session only, not to the user directly.** The user does not want to move between sessions. Use your own judgment on anything that isn't a genuine architecture/behavior change (per the existing describe-first rule) rather than escalating routine calls — escalate real decisions to the orchestrator, who relays to the user and brings the answer back. Still fine for the user to message a session directly if they choose to; this rule is about where a session's own reports/questions go by default.

## Communication

- **"Make me understand" / an explicit teaching or "why" question → drop compression, write full normal prose for that one reply.** Everything else (status updates, routine reporting) stays in the session's configured compressed (caveman) style. This has been triggered several times already (e.g. explaining `crawler.ts`, explaining the soft-failure design intent, explaining request reverse-engineering) — keep honoring it exactly on the same trigger going forward.
- Code, commit messages, and security-relevant findings are always written in normal, uncompressed prose regardless of mode.
- When a claim is made about what code does or what data shows, **verify it** (run the test, re-fetch the endpoint, read the actual source) before stating it as fact — don't rely on memory of an earlier tool result if it's cheap to re-check, and say so explicitly when something turns out to have been checked wrong (see `decision.md` §5, §8's hero-stockout test correction, for examples of this being caught and fixed openly).

## Process

- **TDD for all new Part 2 code**: show the test case list first, wait for explicit user confirmation, only then write the test file, then run it, then take a screenshot as proof. Never write test code before the list is confirmed.
- **Same discipline for any new deliverable doc**: describe its planned structure/content first (what sections, what each contains, why), before writing the file — not just for test code. Established 2026-11-27 after writing `flow.md`/`decision.md`/`architecture.md`/`memory.md`/`knowledgebase.md`/`ruleset.md`/`PROMPT_LOG.md` without describing the plan first.
- **Reuse proven code before redesigning.** Part 1 started from the old unfairIQ project's working Zepto code verbatim, not a rewrite — only build new code where the old project doesn't already have a validated answer.
- **Divide large/uncertain investigations into small, bounded stages with an explicit exit condition each**, rather than attempting a big, open-ended effort in one pass. Check in with the user between stages when a stage's result changes the cost/benefit of continuing (this was done explicitly during the Zepto direct-call investigation).
- Before a costly or open-ended pivot (e.g., rewriting a working deliverable, chasing a reverse-engineering rabbit hole), surface the new evidence and ask rather than deciding unilaterally — but once the user gives a clear go-ahead, execute without re-asking at every micro-step.
- **This applies to every session or agent working on this project, not just the main conversation — no exception even when the test list is already pre-approved.** Pre-approval covers *what* the tests check, not *how* the implementation gets written. Before writing the implementation for any module, describe the actual approach in chat first — what the function does, the key logic/data structures, how it handles the approved edge cases.
  - **This description is written for the agent's own clarity, not as a blocking approval request.** Writing it out is what catches a generic/low-effort implementation before it gets written — it doesn't need the user to review and sign off on every module's internal design; the user has explicitly said they don't want to be the bottleneck/manager for that. Describe, then proceed.
  - **The description still has to be written down somewhere durable before the code gets written, even when it isn't posted in the live chat.** Save it to `Chatlog.md` (project root) first — append, don't overwrite, one entry per module/function, before that module's implementation is written. This is what makes "describe first" a real gate instead of an unverifiable habit: posting in chat is optional, writing to `Chatlog.md` before the code exists is not.
  - **The one thing that still needs an actual yes before proceeding: a genuine change to already-approved architecture or behavior** — new test cases beyond the approved list, a changed semantics for something already specified (e.g. how a write function handles a key collision), anything that isn't just "how do I implement this already-fully-specified thing." That's a real design change, not an implementation description, and gets the same "surface new evidence and ask" treatment as any other costly/open-ended pivot (see below) — this is what's actually being asked for when a session finds a real gap in the approved design mid-implementation.
  Established 2026-11-27 after a delegated session implemented without describing first; refined same day after the user clarified the intent.

## Tooling / environment

- **pnpm**, not npm, for the Part 1 TypeScript project.
- Screenshots go in `SS/` inside the relevant part's folder.
- Delete temporary investigation/smoke-test scripts once their findings are captured in a real file — don't leave throwaway probes (`smoke*.ts`, `probe-*.ts`, `stage0-*.ts`, etc.) lying around in the deliverable folder.

## Safety

- **Never dump an entire browser profile's cookie jar.** `context.cookies()` with no URL filter returns cookies for every domain the profile has ever visited, not just the target site. Always scope to specific URLs. If a mistake like this happens anyway, delete the resulting file immediately, before it's used for anything else — don't wait to be asked.
- The warmed Chrome profile (`D:\chrome-mf-session`) contains the user's real personal session data. Treat it as sensitive; never deliberately extract from it anything beyond what the target site (zepto.com) itself needs.
- Nothing from this project folder should ever be zipped or shared without first checking for exactly this kind of accidental leak.

## Logging

- **Every user prompt gets logged to `PROMPT_LOG.md`, verbatim, in order, as it's received** — standing instruction from 2026-11-27. Append, don't rewrite. This feeds the brief's "send us your AI chat logs" requirement; for a guaranteed byte-exact full copy, also export the session transcript through the app rather than relying solely on this hand-maintained log.
- **When a session's context/usage is running low, write a `handover.md`** (in that session's own working directory — the main checkout or its own worktree) **before stopping**, so a different agent picking up cold knows: exactly where to start, what "done" looks like for the remaining work, and the concrete next step — not just a status dump. Standing instruction from 2026-11-28, applies to every session on this project, not just the main one.

## Git workflow

- **Every branch that gets pushed gets a pull request opened for it** — standing instruction from 2026-11-28. Sub-branches (e.g. `claude/part2-askbox-*`, `claude/part2-page-*`) PR into the branch they were cut from (`part2-crawler`), not straight to `main`; `part2-crawler` itself PRs into `main`.

## Attribution (for any future commits/PRs in this project)

- **No AI attribution lines in this project's commits or PRs** — no `Co-Authored-By: Claude ...`, no "Generated with Claude Code" footer. Explicit user instruction, 2026-11-27, overriding the harness's default attribution behavior for this repo specifically. Commits are authored as the user only (git identity already configured on this machine: `prince-0975` / `prince@anvitra.ai`). The full AI chat logs satisfy the brief's "send us your AI chat logs" requirement separately — commit authorship doesn't need to carry that too.
- `GITHUB_GUIDELINES.md` (project root) has the fuller branching/attribution guidelines — it's gitignored and must never be committed or pushed itself.
- look into the GITHUB_GUIDELINES.md about new info never reveal that in code or mention it and that should be followed as hardcore rule.
