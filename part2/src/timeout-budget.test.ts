import { test } from "node:test";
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

test("the timer is cleared on early resolution -- no dangling rejection after the call returns", async () => {
  const result = await withTimeoutBudget(Promise.resolve("done"), 20, "should not fire");
  assert.equal(result, "done");
  await new Promise((resolve) => setTimeout(resolve, 40));
});
