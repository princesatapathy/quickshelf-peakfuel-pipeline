import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openReferenceDataStore } from "./reference-data.ts";
import { openTierBStore, type TierBItem } from "./tier-b-store.ts";
import { createCitationRegistry } from "./row-citation-registry.ts";
import { getStockEvents, getAnomalyEvents } from "./get-stock-events.ts";

function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), "get-stock-events-test-")), "captures.db");
}

function item(overrides: Partial<TierBItem> = {}): TierBItem {
  return { position: 1, productId: "P001", title: "t", brand: "Peakfuel", price: 100, mrp: 100, inStock: true, sponsored: false, ...overrides };
}

function seed(dbPath: string, stores: { storeId: string; city: string }[], keywords: string[]) {
  const refStore = openReferenceDataStore(dbPath);
  refStore.saveStores(stores.map((s, i) => ({ ...s, name: s.storeId, lat: i, lng: 1 })));
  refStore.saveKeywords(keywords.map((keyword) => ({ keyword, monthlySearches: 1000 })));
  refStore.close();
  return openTierBStore(dbPath);
}

test("mints stock_transition per event", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S04", city: "Bengaluru" }], ["protein bar"]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-10", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ inStock: true }),
  ]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-11", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ inStock: false }),
  ]);
  tierBStore.close();

  const registry = createCitationRegistry();
  const rows = getStockEvents(dbPath, { store: "S04", days: ["2026-11-10", "2026-11-11"], trackedBrand: "Peakfuel" }, registry);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].metricKey.metric, "stock_transition");
  assert.equal(rows[0].value.kind, "categorical");
});

test("a product with no transitions returns an empty list, not an error", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S04", city: "Bengaluru" }], ["protein bar"]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-10", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);
  tierBStore.close();

  const registry = createCitationRegistry();
  const rows = getStockEvents(dbPath, { store: "S04", days: ["2026-11-10"], trackedBrand: "Peakfuel" }, registry);
  assert.deepEqual(rows, []);
});

test("a dominance onset mints type sponsored_push, with brand as its own citable field", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S01", city: "Bengaluru" }], ["protein bar"]);
  for (const day of ["2026-11-11", "2026-11-12", "2026-11-13"]) {
    tierBStore.promotePage({ storeId: "S01", keyword: "protein bar", day, page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
      item({ brand: "Brawn", sponsored: true }),
    ]);
  }
  tierBStore.close();

  const registry = createCitationRegistry();
  const rows = getAnomalyEvents(dbPath, { city: "Bengaluru", keyword: "protein bar", days: ["2026-11-11", "2026-11-12", "2026-11-13"], trackedBrand: "Peakfuel" }, registry);
  const pushRow = rows.find((r) => r.display === "sponsored_push");
  assert.ok(pushRow);

  // Brand is minted as its own citable row (EntityFields has no brand slot), found by
  // walking the registry's token sequence since getAnomalyEvents only returns the
  // anomaly_type rows themselves.
  let brandRow;
  for (let i = 1; (brandRow = registry.resolve(`r_${i}`)) !== undefined; i++) {
    if (brandRow.metricKey.metric === "dominant_brand") break;
  }
  assert.equal(brandRow?.display, "Brawn");
});

test("an in_stock_to_out transition that starts a sustained (3+ day) run mints type stockout", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S04", city: "Bengaluru" }], ["protein bar"]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-10", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ inStock: true }),
  ]);
  for (const day of ["2026-11-11", "2026-11-12", "2026-11-13"]) {
    tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day, page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item({ inStock: false })]);
  }
  tierBStore.close();

  const registry = createCitationRegistry();
  const rows = getAnomalyEvents(dbPath, { store: "S04", days: ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"], trackedBrand: "Peakfuel" }, registry);
  const stockoutRow = rows.find((r) => r.display === "stockout");
  assert.ok(stockoutRow);
  assert.equal(stockoutRow!.day, "2026-11-11");
});

test("a single-day OOS flicker (not sustained) does not mint a stockout anomaly", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S04", city: "Bengaluru" }], ["protein bar"]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-10", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ inStock: true }),
  ]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-11", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ inStock: false }),
  ]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-12", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ inStock: true }),
  ]);
  tierBStore.close();

  const registry = createCitationRegistry();
  const rows = getAnomalyEvents(dbPath, { store: "S04", days: ["2026-11-10", "2026-11-11", "2026-11-12"], trackedBrand: "Peakfuel" }, registry);
  assert.equal(rows.some((r) => r.display === "stockout"), false);
});

test("both kinds appear together, day-ordered, when both occur in the same window", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S04", city: "Bengaluru" }], ["protein bar"]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-10", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ inStock: true }),
  ]);
  tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day: "2026-11-11", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ inStock: false, brand: "Peakfuel", sponsored: false }),
  ]);
  for (const day of ["2026-11-12", "2026-11-13", "2026-11-14"]) {
    tierBStore.promotePage({ storeId: "S04", keyword: "protein bar", day, page: 1, outcome: "promoted", reason: null, total: 2, hasNext: false }, [
      item({ inStock: false }),
      item({ position: 2, productId: "P002", brand: "Brawn", sponsored: true }),
    ]);
  }
  tierBStore.close();

  const registry = createCitationRegistry();
  const rows = getAnomalyEvents(
    dbPath,
    { store: "S04", city: "Bengaluru", keyword: "protein bar", days: ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14"], trackedBrand: "Peakfuel" },
    registry,
  );
  const days = rows.map((r) => r.day);
  assert.deepEqual(days, [...days].sort());
  assert.ok(rows.some((r) => r.display === "stockout"));
  assert.ok(rows.some((r) => r.display === "sponsored_push"));
});
