import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldRetry, RETRY_ATTEMPT_CAP } from "./retry-policy.ts";

test("below the cap, a retry-classified outcome should retry", () => {
  assert.equal(shouldRetry("retry", 0), true);
  assert.equal(shouldRetry("retry", 1), true);
  assert.equal(shouldRetry("retry", RETRY_ATTEMPT_CAP - 1), true);
});

test("at exactly the cap, a retry-classified outcome stops retrying", () => {
  assert.equal(shouldRetry("retry", RETRY_ATTEMPT_CAP), false);
});

test("a dead outcome never retries, regardless of attempt count", () => {
  assert.equal(shouldRetry("dead", 0), false);
});

test("a rate_limited (429 requeue) outcome never retries via this cap, regardless of attempt count", () => {
  assert.equal(shouldRetry("rate_limited", 0), false);
});
