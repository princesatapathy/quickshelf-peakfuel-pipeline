import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { withTimeoutBudget } from "./timeout-budget.ts";

test("resolves with the real value when the promise settles before the timeout", async () => {
  const result = await withTimeoutBudget(Promise.resolve("real value"), 50, "should not fire");
  assert.equal(result, "real value");
});

test("rejects with the given message when the promise never settles within the budget", async () => {
  const neverSettles = new Promise<never>(() => {});
  await assert.rejects(withTimeoutBudget(neverSettles, 20, "budget exhausted"), /budget exhausted/);
});

test("propagates the promise's own rejection when it rejects before the timeout", async () => {
  const failsFast = Promise.reject(new Error("real failure"));
  await assert.rejects(withTimeoutBudget(failsFast, 50, "should not fire"), /real failure/);
});

test("the timer is actually canceled on early resolution, not just left to lose the race", async () => {
  // Promise.race alone would also make this call resolve correctly even if
  // clearTimeout were deleted -- the real point of the finally block is that
  // the now-pointless timer is canceled rather than left running. Spy on the
  // global so a regression that drops clearTimeout fails this test.
  const clearTimeoutSpy = mock.method(global, "clearTimeout");
  try {
    const result = await withTimeoutBudget(Promise.resolve("done"), 1000, "should not fire");
    assert.equal(result, "done");
    assert.equal(clearTimeoutSpy.mock.callCount(), 1);
  } finally {
    clearTimeoutSpy.mock.restore();
  }
});
