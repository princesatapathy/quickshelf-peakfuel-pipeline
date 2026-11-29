import { test } from "node:test";
import assert from "node:assert/strict";
import { openTierBStore, type TierBItem } from "./tier-b-store.ts";

function item(overrides: Partial<TierBItem> = {}): TierBItem {
  return { position: 1, productId: "P001", title: "Oats Small", brand: "Peakfuel", price: 95, mrp: 100, inStock: true, sponsored: false, ...overrides };
}

test("promotePage writes a promoted page row and every item row atomically, both immediately readable", () => {
  const store = openTierBStore(":memory:");
  const cell = { storeId: "S01", keyword: "oats", day: "2026-11-05", page: 1 };
  const items = [item({ position: 1, productId: "P001" }), item({ position: 2, productId: "P002" })];

  store.promotePage({ ...cell, outcome: "promoted", reason: null, total: 20, hasNext: true }, items);

  assert.equal(store.getPageOutcome(cell), "promoted");
  const history = store.getPriceHistory("S01", "P001", "2026-11-06");
  assert.deepEqual(history, [95]);
  store.close();
});

test("promotePage for a rejected page writes only the page row, zero item rows", () => {
  const store = openTierBStore(":memory:");
  const cell = { storeId: "S01", keyword: "oats", day: "2026-11-05", page: 1 };

  store.promotePage({ ...cell, outcome: "rejected", reason: "rejected:price_anomaly", total: 20, hasNext: true }, []);

  assert.equal(store.getPageOutcome(cell), "rejected");
  const history = store.getPriceHistory("S01", "P001", "2026-11-06");
  assert.deepEqual(history, []);
  store.close();
});

test("three distinct states for the same cell: never processed, rejected, promoted", () => {
  const store = openTierBStore(":memory:");
  const neverProcessed = { storeId: "S01", keyword: "oats", day: "2026-11-05", page: 1 };
  const rejected = { storeId: "S01", keyword: "oats", day: "2026-11-06", page: 1 };
  const promoted = { storeId: "S01", keyword: "oats", day: "2026-11-07", page: 1 };

  store.promotePage({ ...rejected, outcome: "rejected", reason: "rejected:quality_gate:missing_total", total: null, hasNext: null }, []);
  store.promotePage({ ...promoted, outcome: "promoted", reason: null, total: 20, hasNext: true }, [item()]);

  assert.equal(store.getPageOutcome(neverProcessed), null);
  assert.equal(store.getPageOutcome(rejected), "rejected");
  assert.equal(store.getPageOutcome(promoted), "promoted");
  store.close();
});

test("getPriceHistory returns only promoted prices strictly before beforeDay, ordered by day", () => {
  const store = openTierBStore(":memory:");
  const base = { storeId: "S01", keyword: "oats", page: 1 };

  store.promotePage({ ...base, day: "2026-11-01", outcome: "promoted", reason: null, total: 1, hasNext: false }, [item({ position: 1, productId: "P001", price: 100 })]);
  store.promotePage({ ...base, day: "2026-11-02", outcome: "promoted", reason: null, total: 1, hasNext: false }, [item({ position: 1, productId: "P001", price: 90 })]);
  store.promotePage({ ...base, day: "2026-11-03", outcome: "rejected", reason: "rejected:price_anomaly", total: 1, hasNext: false }, []);
  store.promotePage({ ...base, day: "2026-11-04", outcome: "promoted", reason: null, total: 1, hasNext: false }, [item({ position: 1, productId: "P001", price: 85 })]);

  const history = store.getPriceHistory("S01", "P001", "2026-11-04");
  assert.deepEqual(history, [100, 90]);
  store.close();
});

test("getMostRecentPromotedBatch returns the nearest-prior promoted page's items for that exact page, or null", () => {
  const store = openTierBStore(":memory:");
  const base = { storeId: "S01", keyword: "oats", page: 1 };

  assert.equal(store.getMostRecentPromotedBatch("S01", "oats", 1, "2026-11-05"), null);

  store.promotePage({ ...base, day: "2026-11-01", outcome: "promoted", reason: null, total: 1, hasNext: false }, [item({ position: 1, productId: "P001" })]);
  store.promotePage({ ...base, day: "2026-11-03", outcome: "promoted", reason: null, total: 1, hasNext: false }, [item({ position: 1, productId: "P002" })]);

  const mostRecent = store.getMostRecentPromotedBatch("S01", "oats", 1, "2026-11-05");
  assert.equal(mostRecent?.length, 1);
  assert.equal(mostRecent?.[0].productId, "P002");
  store.close();
});

test("promotePage is idempotent — a second call for the same cell is a no-op", () => {
  const store = openTierBStore(":memory:");
  const cell = { storeId: "S01", keyword: "oats", day: "2026-11-05", page: 1 };

  store.promotePage({ ...cell, outcome: "promoted", reason: null, total: 20, hasNext: true }, [item({ position: 1, productId: "P001", price: 95 })]);
  store.promotePage({ ...cell, outcome: "rejected", reason: "rejected:price_anomaly", total: 20, hasNext: true }, []);

  assert.equal(store.getPageOutcome(cell), "promoted");
  const history = store.getPriceHistory("S01", "P001", "2026-11-06");
  assert.deepEqual(history, [95]);
  store.close();
});
