import { test } from "node:test";
import assert from "node:assert/strict";
import { isPriceAnomalous, isPriceOutOfMrpBounds } from "./price-anomaly.ts";

test("new price within normal variance of history is not anomalous", () => {
  const history = [500, 500, 450, 475, 500, 425];
  assert.equal(isPriceAnomalous(history, 502), false);
});

test("new price far outside that variance is anomalous", () => {
  const history = [500, 500, 450, 475, 500, 425];
  assert.equal(isPriceAnomalous(history, 50), true);
});

test("zero bounce guard: flat history never produces NaN/Infinity, falls back to percentage check", () => {
  const history = [500, 500, 500, 500];
  const result = isPriceAnomalous(history, 510);
  assert.equal(Number.isNaN(result as unknown as number), false);
  assert.equal(result, false);
});

test("zero bounce + a real change is still flagged via the percentage fallback", () => {
  const history = [500, 500, 500, 500];
  assert.equal(isPriceAnomalous(history, 50), true);
});

test("no history-poisoning side effect: pure, deterministic, never mutates history", () => {
  const history = [500, 510, 495, 505];
  const historySnapshot = [...history];
  const first = isPriceAnomalous(history, 502);
  const second = isPriceAnomalous(history, 502);
  assert.equal(first, second);
  assert.deepEqual(history, historySnapshot);
});

test("a routine MRP-discount day is not anomalous", () => {
  const mrp = 500;
  const history = [mrp, mrp, mrp, mrp];
  assert.equal(isPriceAnomalous(history, mrp * 0.85), false);
});

test("price of 0 is out of MRP bounds", () => {
  assert.equal(isPriceOutOfMrpBounds(0, 500), true);
});

test("price above mrp is out of MRP bounds", () => {
  assert.equal(isPriceOutOfMrpBounds(501, 500), true);
});

test("price between 0 (exclusive) and mrp (inclusive) is within bounds", () => {
  assert.equal(isPriceOutOfMrpBounds(500, 500), false);
  assert.equal(isPriceOutOfMrpBounds(425, 500), false);
});

test("an mrp that is itself <= 0 means bounds can never be satisfied", () => {
  assert.equal(isPriceOutOfMrpBounds(100, 0), true);
  assert.equal(isPriceOutOfMrpBounds(100, -5), true);
});
