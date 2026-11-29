import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyOutcome } from "./failure-classifier.ts";

test("429 is classified as rate_limited, never a counted retry attempt", () => {
  const outcome = classifyOutcome({ httpStatus: 429, day: "2026-11-05", storeId: "S01", page: 1, isSoftFailure: false });
  assert.equal(outcome, "rate_limited");
});

test("502 on the exact bad-day + bad-store + page>1 combination is dead — deterministic, not worth retrying", () => {
  const outcome = classifyOutcome({ httpStatus: 502, day: "2026-11-09", storeId: "S01", page: 2, isSoftFailure: false });
  assert.equal(outcome, "dead");
});

test("the same bad-day + bad-store 502, but page=1, is NOT the dead case — falls through to retry", () => {
  const outcome = classifyOutcome({ httpStatus: 502, day: "2026-11-09", storeId: "S01", page: 1, isSoftFailure: false });
  assert.equal(outcome, "retry");
});

test("500 is retryable — the chaos is unseeded per-request, so a retry usually succeeds", () => {
  const outcome = classifyOutcome({ httpStatus: 500, day: "2026-11-05", storeId: "S01", page: 1, isSoftFailure: false });
  assert.equal(outcome, "retry");
});

test("soft failure (200 with total missing) is retryable, same as a hard error", () => {
  const outcome = classifyOutcome({ httpStatus: 200, day: "2026-11-05", storeId: "S01", page: 1, isSoftFailure: true });
  assert.equal(outcome, "retry");
});

test("400 fails fast — never retried", () => {
  const outcome = classifyOutcome({ httpStatus: 400, day: "2026-11-05", storeId: "S01", page: 1, isSoftFailure: false });
  assert.equal(outcome, "fail_fast");
});
