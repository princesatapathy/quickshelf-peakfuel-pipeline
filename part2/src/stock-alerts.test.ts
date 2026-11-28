import { test } from "node:test";
import assert from "node:assert/strict";
import { findPersistentStockouts, type DayKeyedItems } from "./stock-alerts.ts";
import type { TierBItem } from "./tier-b-store.ts";

function item(overrides: Partial<TierBItem>): TierBItem {
  return {
    position: 1,
    productId: "P001",
    title: "Peakfuel Chocolate Protein Bar Small",
    brand: "Peakfuel",
    price: 85,
    mrp: 85,
    inStock: true,
    sponsored: false,
    ...overrides,
  };
}

function day(day: string, storeId: string, items: TierBItem[]): DayKeyedItems {
  return { day, storeId, items };
}

test("brand's own product out of stock on both the latest and prior measured day is a persistent alert", () => {
  const latest = day("2026-11-12", "S04", [item({ inStock: false })]);
  const previous = day("2026-11-11", "S04", [item({ inStock: false })]);
  const alerts = findPersistentStockouts(latest, previous, "Peakfuel");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].productId, "P001");
  assert.equal(alerts[0].persistentSinceDay, "2026-11-11");
});

test("out of stock today but in stock the prior day is not alerted -- can't yet tell from noise", () => {
  const latest = day("2026-11-03", "S05", [item({ inStock: false })]);
  const previous = day("2026-11-02", "S05", [item({ inStock: true })]);
  const alerts = findPersistentStockouts(latest, previous, "Peakfuel");
  assert.equal(alerts.length, 0);
});

test("a different brand's persistent stockout is excluded", () => {
  const latest = day("2026-11-12", "S04", [item({ brand: "Brawn", productId: "P099", inStock: false })]);
  const previous = day("2026-11-11", "S04", [item({ brand: "Brawn", productId: "P099", inStock: false })]);
  const alerts = findPersistentStockouts(latest, previous, "Peakfuel");
  assert.equal(alerts.length, 0);
});

test("no prior measured day at all means nothing to compare against -- no alerts", () => {
  const latest = day("2026-11-01", "S04", [item({ inStock: false })]);
  const alerts = findPersistentStockouts(latest, null, "Peakfuel");
  assert.equal(alerts.length, 0);
});

test("S07 and S03 are the same physical store (knowledgebase.md alias) -- matches across either ID", () => {
  const latest = day("2026-11-12", "S07", [item({ inStock: false })]);
  const previous = day("2026-11-11", "S03", [item({ inStock: false })]);
  const alerts = findPersistentStockouts(latest, previous, "Peakfuel");
  assert.equal(alerts.length, 1);
});
