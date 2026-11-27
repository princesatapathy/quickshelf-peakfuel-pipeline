# Ruleset — operating rules for this project

Rules established during this session, on top of the global `~/.claude/CLAUDE.md` standards (YAGNI, DRY after 2nd duplication, Fail Fast, Simple First, delete aggressively, semantic naming). Project-specific; follow these for the rest of this take-home.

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

## Attribution (for any future commits/PRs in this project)

- Git commit messages end with: `Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>`
- Pull request descriptions end with: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`
