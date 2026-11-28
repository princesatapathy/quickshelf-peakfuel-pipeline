import { test } from "node:test";
import assert from "node:assert/strict";
import { pickHeadline } from "./headline.ts";

test("trending up", () => {
  assert.deepEqual(pickHeadline({ direction: "up" }, null), { direction: "up", cause: null });
});

test("trending down with a known cause names it", () => {
  assert.deepEqual(pickHeadline({ direction: "down" }, "stock"), { direction: "down", cause: "stock" });
});

test("trending down with an unclear cause says so, doesn't invent one", () => {
  assert.deepEqual(pickHeadline({ direction: "down" }, "unclear"), { direction: "down", cause: "unclear" });
});

test("flat", () => {
  assert.deepEqual(pickHeadline({ direction: "flat" }, null), { direction: "flat", cause: null });
});

test("insufficient data never claims a trend, ignores any cause passed in", () => {
  assert.deepEqual(pickHeadline({ direction: "insufficient_data" }, "stock"), { direction: "insufficient_data", cause: null });
});
