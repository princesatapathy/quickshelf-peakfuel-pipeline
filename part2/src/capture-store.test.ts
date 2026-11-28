import { test } from "node:test";
import assert from "node:assert/strict";
import { openCaptureStore } from "./capture-store.ts";
import { workCellKey } from "./work-queue.ts";

test("idempotent double-write — writing the same success key twice doesn't error and leaves exactly one row", () => {
  const store = openCaptureStore(":memory:");
  const cell = { storeId: "S01", keyword: "protein bar", day: "2026-11-05", page: 1 };

  store.recordOutcome({ ...cell, status: "success", httpStatus: 200, failureReason: null, hasNext: false, total: 3, rawResponse: "{}" });
  store.recordOutcome({ ...cell, status: "success", httpStatus: 200, failureReason: null, hasNext: false, total: 3, rawResponse: "{}" });

  const skipSet = store.getSkipSet();
  assert.equal(skipSet.size, 1);
  assert.ok(skipSet.has(workCellKey(cell)));
  store.close();
});

test("getSkipSet() includes success and dead rows, excludes failed rows", () => {
  const store = openCaptureStore(":memory:");
  const successCell = { storeId: "S01", keyword: "protein bar", day: "2026-11-05", page: 1 };
  const deadCell = { storeId: "S04", keyword: "protein bar", day: "2026-11-09", page: 2 };
  const failedCell = { storeId: "S02", keyword: "oats", day: "2026-11-06", page: 1 };

  store.recordOutcome({ ...successCell, status: "success", httpStatus: 200, failureReason: null, hasNext: false, total: 3, rawResponse: "{}" });
  store.recordOutcome({ ...deadCell, status: "dead", httpStatus: 502, failureReason: "502:bad_day_502", hasNext: null, total: null, rawResponse: null });
  store.recordOutcome({ ...failedCell, status: "failed", httpStatus: 500, failureReason: "500:retries_exhausted", hasNext: null, total: null, rawResponse: null });

  const skipSet = store.getSkipSet();
  assert.equal(skipSet.size, 2);
  assert.ok(skipSet.has(workCellKey(successCell)));
  assert.ok(skipSet.has(workCellKey(deadCell)));
  assert.ok(!skipSet.has(workCellKey(failedCell)));
  store.close();
});

test("a failed row is overwritten by a later success for the same key", () => {
  const store = openCaptureStore(":memory:");
  const cell = { storeId: "S02", keyword: "oats", day: "2026-11-06", page: 1 };

  store.recordOutcome({ ...cell, status: "failed", httpStatus: 500, failureReason: "500:retries_exhausted", hasNext: null, total: null, rawResponse: null });
  assert.equal(store.getSkipSet().size, 0);

  store.recordOutcome({ ...cell, status: "success", httpStatus: 200, failureReason: null, hasNext: false, total: 5, rawResponse: "{}" });
  const skipSet = store.getSkipSet();
  assert.equal(skipSet.size, 1);
  assert.ok(skipSet.has(workCellKey(cell)));
  store.close();
});

test("a success row is never overwritten by a later write for the same key", () => {
  const store = openCaptureStore(":memory:");
  const cell = { storeId: "S01", keyword: "protein bar", day: "2026-11-05", page: 1 };

  store.recordOutcome({ ...cell, status: "success", httpStatus: 200, failureReason: null, hasNext: false, total: 3, rawResponse: "{}" });
  store.recordOutcome({ ...cell, status: "dead", httpStatus: 502, failureReason: "502:bad_day_502", hasNext: null, total: null, rawResponse: null });

  const totals = store.getPageOneTotals();
  assert.equal(totals.get(workCellKey(cell)), 3);
  store.close();
});

test("getPageOneTotals() returns only stored page-1 successes, keyed by (store, keyword, day)", () => {
  const store = openCaptureStore(":memory:");
  const successPageOne = { storeId: "S01", keyword: "protein bar", day: "2026-11-05", page: 1 };
  const successPageTwo = { storeId: "S01", keyword: "protein bar", day: "2026-11-05", page: 2 };
  const deadPageOne = { storeId: "S04", keyword: "oats", day: "2026-11-09", page: 1 };

  store.recordOutcome({ ...successPageOne, status: "success", httpStatus: 200, failureReason: null, hasNext: true, total: 20, rawResponse: "{}" });
  store.recordOutcome({ ...successPageTwo, status: "success", httpStatus: 200, failureReason: null, hasNext: false, total: 20, rawResponse: "{}" });
  store.recordOutcome({ ...deadPageOne, status: "dead", httpStatus: 502, failureReason: "502:bad_day_502", hasNext: null, total: null, rawResponse: null });

  const totals = store.getPageOneTotals();
  assert.equal(totals.size, 1);
  assert.equal(totals.get(workCellKey(successPageOne)), 20);
  store.close();
});
