import { test } from "node:test";
import assert from "node:assert/strict";
import { openTierBStore, type TierBItem } from "./tier-b-store.ts";
import { getPageDisplay } from "./page-display-reader.ts";

function item(overrides: Partial<TierBItem> = {}): TierBItem {
  return { position: 1, productId: "P001", title: "Oats", brand: "Peakfuel", price: 95, mrp: 100, inStock: true, sponsored: false, ...overrides };
}

test("a promoted page for today maps to Live", () => {
  const store = openTierBStore(":memory:");
  const cell = { storeId: "S01", keyword: "oats", page: 1 };
  store.promotePage({ ...cell, day: "2026-11-05", outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);

  const display = getPageDisplay(store, cell.storeId, cell.keyword, cell.page, "2026-11-05");
  assert.equal(display.label, "Live");
  assert.equal(display.confidence, 100);
  assert.deepEqual(display.value, [item()]);
  store.close();
});

test("a promoted page only from an earlier day maps to the correct stale confidence via real day-gap math", () => {
  const store = openTierBStore(":memory:");
  const cell = { storeId: "S01", keyword: "oats", page: 1 };
  store.promotePage({ ...cell, day: "2026-11-04", outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);

  const display = getPageDisplay(store, cell.storeId, cell.keyword, cell.page, "2026-11-05");
  assert.equal(display.label, "2026-11-04");
  assert.equal(display.confidence, 52);
  assert.deepEqual(display.value, [item()]);
  store.close();
});

test("no promoted page ever for that page maps to the hard not-yet-measured cutoff", () => {
  const store = openTierBStore(":memory:");
  const display = getPageDisplay(store, "S01", "oats", 1, "2026-11-05");
  assert.equal(display.label, "not yet measured");
  assert.equal(display.confidence, 0);
  assert.equal(display.value, null);
  store.close();
});
