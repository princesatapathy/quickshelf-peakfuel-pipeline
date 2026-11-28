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

test("brand's own product out of stock on the display day and both nearest prior days (3 total) is a persistent alert", () => {
  const latest = day("2026-11-14", "S04", [item({ inStock: false })]);
  const priorDays = [day("2026-11-13", "S04", [item({ inStock: false })]), day("2026-11-12", "S04", [item({ inStock: false })])];
  const alerts = findPersistentStockouts(latest, priorDays, "Peakfuel");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].productId, "P001");
  assert.equal(alerts[0].persistentSinceDay, "2026-11-12");
});

test("out of stock on only the last 2 measured days (not 3) is not alerted -- the real noise cutoff found live", () => {
  const latest = day("2026-11-14", "S11", [item({ inStock: false })]);
  const priorDays = [day("2026-11-13", "S11", [item({ inStock: false })]), day("2026-11-12", "S11", [item({ inStock: true })])];
  const alerts = findPersistentStockouts(latest, priorDays, "Peakfuel");
  assert.equal(alerts.length, 0);
});

test("a different brand's persistent stockout is excluded", () => {
  const latest = day("2026-11-14", "S04", [item({ brand: "Brawn", productId: "P099", inStock: false })]);
  const priorDays = [day("2026-11-13", "S04", [item({ brand: "Brawn", productId: "P099", inStock: false })]), day("2026-11-12", "S04", [item({ brand: "Brawn", productId: "P099", inStock: false })])];
  const alerts = findPersistentStockouts(latest, priorDays, "Peakfuel");
  assert.equal(alerts.length, 0);
});

test("fewer prior days than needed to confirm persistence -- no alerts", () => {
  const latest = day("2026-11-01", "S04", [item({ inStock: false })]);
  const alerts = findPersistentStockouts(latest, [], "Peakfuel");
  assert.equal(alerts.length, 0);
});

test("S07 and S03 are the same physical store (knowledgebase.md alias) -- matches across either ID", () => {
  const latest = day("2026-11-14", "S07", [item({ inStock: false })]);
  const priorDays = [day("2026-11-13", "S03", [item({ inStock: false })]), day("2026-11-12", "S07", [item({ inStock: false })])];
  const alerts = findPersistentStockouts(latest, priorDays, "Peakfuel");
  assert.equal(alerts.length, 1);
});
