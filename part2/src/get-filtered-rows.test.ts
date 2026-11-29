import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTierBStore, type TierBItem } from "./tier-b-store.ts";
import { openReferenceDataStore } from "./reference-data.ts";
import { createCitationRegistry } from "./row-citation-registry.ts";
import { getFilteredRows } from "./get-filtered-rows.ts";

function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), "get-filtered-rows-test-")), "captures.db");
}

function seedReferenceDataForDedup(dbPath: string): void {
  const refStore = openReferenceDataStore(dbPath);
  refStore.saveStores([
    { storeId: "S03", name: "Indiranagar", city: "Bengaluru", lat: 12.9784, lng: 77.6408 },
    { storeId: "S07", name: "Indiranagar 100ft Rd", city: "Bengaluru", lat: 12.9784, lng: 77.6408 },
  ]);
  refStore.saveKeywords([{ keyword: "oats", monthlySearches: 1000 }]);
  refStore.close();
}

function item(overrides: Partial<TierBItem> = {}): TierBItem {
  return { position: 1, productId: "P001", title: "t", brand: "Peakfuel", price: 100, mrp: 100, inStock: true, sponsored: false, ...overrides };
}

test("mints 3 separate CitedRows per matching item", () => {
  const dbPath = tempDbPath();
  const tierBStore = openTierBStore(dbPath);
  tierBStore.promotePage({ storeId: "S01", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);
  tierBStore.close();

  const registry = createCitationRegistry();
  const rows = getFilteredRows(dbPath, { store: "S01" }, registry);
  const metrics = rows.map((r) => r.metricKey.metric).sort();
  assert.deepEqual(metrics, ["in_stock", "price", "sponsored"]);
});

test("a call with no store/keyword/day filter is refused, not an unbounded dump", () => {
  const dbPath = tempDbPath();
  openTierBStore(dbPath).close();

  const registry = createCitationRegistry();
  assert.throws(() => getFilteredRows(dbPath, {}, registry));
});

test("a store filter given as the alias resolves to the canonical store's rows", () => {
  const dbPath = tempDbPath();
  const tierBStore = openTierBStore(dbPath);
  tierBStore.promotePage({ storeId: "S03", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);
  tierBStore.promotePage({ storeId: "S07", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);
  tierBStore.close();
  seedReferenceDataForDedup(dbPath);

  const registry = createCitationRegistry();
  const rows = getFilteredRows(dbPath, { store: "S07" }, registry);
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.entityFields.storeId === "S03"));
});

test("a no-store query never lists the same physical location twice under two ids", () => {
  const dbPath = tempDbPath();
  const tierBStore = openTierBStore(dbPath);
  tierBStore.promotePage({ storeId: "S03", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);
  tierBStore.promotePage({ storeId: "S07", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);
  tierBStore.close();
  seedReferenceDataForDedup(dbPath);

  const registry = createCitationRegistry();
  const rows = getFilteredRows(dbPath, { keyword: "oats" }, registry);
  const distinctStoreIds = new Set(rows.map((r) => r.entityFields.storeId));
  assert.deepEqual([...distinctStoreIds], ["S03"]);
});

test("result count respects the cap", () => {
  const dbPath = tempDbPath();
  const tierBStore = openTierBStore(dbPath);
  for (let page = 1; page <= 3; page++) {
    const items = Array.from({ length: 8 }, (_, i) => item({ position: i + 1, productId: `P${page}${i}` }));
    tierBStore.promotePage({ storeId: "S01", keyword: "oats", day: "2026-11-01", page, outcome: "promoted", reason: null, total: 24, hasNext: page < 3 }, items);
  }
  tierBStore.close();

  const registry = createCitationRegistry();
  const rows = getFilteredRows(dbPath, { store: "S01" }, registry, 5);
  const distinctItems = new Set(rows.map((r) => r.metricKey.productId));
  assert.ok(distinctItems.size <= 5);
});
