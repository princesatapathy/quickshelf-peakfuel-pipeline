import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openReferenceDataStore } from "./reference-data.ts";
import { openTierBStore, type TierBItem } from "./tier-b-store.ts";
import { createCitationRegistry } from "./row-citation-registry.ts";
import { getVisibilityTrend } from "./get-visibility-trend.ts";

function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), "get-visibility-trend-test-")), "captures.db");
}

function item(overrides: Partial<TierBItem> = {}): TierBItem {
  return { position: 1, productId: "P001", title: "t", brand: "Peakfuel", price: 100, mrp: 100, inStock: true, sponsored: false, ...overrides };
}

function seed(dbPath: string, stores: { storeId: string; city: string }[]) {
  const refStore = openReferenceDataStore(dbPath);
  refStore.saveStores(stores.map((s) => ({ ...s, name: s.storeId, lat: s.storeId === "S01" ? 1 : 2, lng: 1 })));
  refStore.saveKeywords([{ keyword: "oats", monthlySearches: 1000 }]);
  refStore.close();
  return openTierBStore(dbPath);
}

test("store-given branch: per-day owned/rented CitedRow pair for a single resolved store", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S01", city: "Bengaluru" }]);
  tierBStore.promotePage({ storeId: "S01", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ brand: "Peakfuel", sponsored: false }),
  ]);
  tierBStore.close();

  const registry = createCitationRegistry();
  const result = getVisibilityTrend(dbPath, { store: "S01", keyword: "oats", days: ["2026-11-01"], trackedBrand: "Peakfuel" }, registry);

  assert.equal(result.rows.length, 2); // owned + rented for the one day
  const owned = result.rows.find((r) => r.metricKey.metric === "owned_visibility")!;
  assert.equal(owned.value.kind, "number");
  assert.equal((owned.value as { kind: "number"; value: number }).value, 1);
});

test("store-given branch: a day with no promoted page-1 data mints not_measured", () => {
  const dbPath = tempDbPath();
  seed(dbPath, [{ storeId: "S01", city: "Bengaluru" }]).close();

  const registry = createCitationRegistry();
  const result = getVisibilityTrend(dbPath, { store: "S01", keyword: "oats", days: ["2026-11-01"], trackedBrand: "Peakfuel" }, registry);

  const owned = result.rows.find((r) => r.metricKey.metric === "owned_visibility")!;
  assert.equal(owned.value.kind, "not_measured");
});

test("store-given branch: multiple days return pairs in day order", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S01", city: "Bengaluru" }]);
  for (const day of ["2026-11-01", "2026-11-02"]) {
    tierBStore.promotePage({ storeId: "S01", keyword: "oats", day, page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);
  }
  tierBStore.close();

  const registry = createCitationRegistry();
  const result = getVisibilityTrend(dbPath, { store: "S01", keyword: "oats", days: ["2026-11-01", "2026-11-02"], trackedBrand: "Peakfuel" }, registry);
  const owned = result.rows.filter((r) => r.metricKey.metric === "owned_visibility");
  assert.deepEqual(owned.map((r) => r.metricKey.day), ["2026-11-01", "2026-11-02"]);
});

test("city branch: one deduped figure per day, never a raw per-store array", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [
    { storeId: "S03", city: "Bengaluru" },
    { storeId: "S07", city: "Bengaluru" },
  ]);
  for (const storeId of ["S03", "S07"]) {
    tierBStore.promotePage({ storeId, keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
      item({ brand: "Peakfuel", sponsored: false }),
    ]);
  }
  tierBStore.close();

  const registry = createCitationRegistry();
  const result = getVisibilityTrend(dbPath, { city: "Bengaluru", keyword: "oats", days: ["2026-11-01"], trackedBrand: "Peakfuel" }, registry);
  const ownedRowsForDay = result.rows.filter((r) => r.metricKey.metric === "owned_visibility" && r.metricKey.day === "2026-11-01");
  assert.equal(ownedRowsForDay.length, 1); // one deduped figure, not one per store
});

test("city branch: period summary's first-to-last delta is correct", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [{ storeId: "S01", city: "Bengaluru" }]);
  tierBStore.promotePage({ storeId: "S01", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ brand: "Peakfuel", sponsored: false }),
  ]);
  tierBStore.promotePage({ storeId: "S01", keyword: "oats", day: "2026-11-02", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [
    item({ brand: "Grainly", sponsored: false }),
  ]);
  tierBStore.close();

  const registry = createCitationRegistry();
  const result = getVisibilityTrend(dbPath, { city: "Bengaluru", keyword: "oats", days: ["2026-11-01", "2026-11-02"], trackedBrand: "Peakfuel" }, registry);
  assert.ok(result.periodSummary);
  const ownedDelta = result.periodSummary!.rows.find((r) => r.metricKey.metric === "owned_visibility_period_delta")!;
  assert.equal((ownedDelta.value as { kind: "number"; value: number }).value, -1);
});

test("city branch: contributingStores/notMeasuredStores split correctly", () => {
  const dbPath = tempDbPath();
  const tierBStore = seed(dbPath, [
    { storeId: "S01", city: "Bengaluru" },
    { storeId: "S02", city: "Bengaluru" },
  ]);
  tierBStore.promotePage({ storeId: "S01", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false }, [item()]);
  tierBStore.close();

  const registry = createCitationRegistry();
  const result = getVisibilityTrend(dbPath, { city: "Bengaluru", keyword: "oats", days: ["2026-11-01"], trackedBrand: "Peakfuel" }, registry);
  assert.deepEqual(result.periodSummary!.contributingStores, ["S01"]);
  assert.deepEqual(result.periodSummary!.notMeasuredStores, ["S02"]);
});

test("city branch: every contributor null for a day -> that day's aggregate is not_measured, never 0", () => {
  const dbPath = tempDbPath();
  seed(dbPath, [{ storeId: "S01", city: "Bengaluru" }]).close();

  const registry = createCitationRegistry();
  const result = getVisibilityTrend(dbPath, { city: "Bengaluru", keyword: "oats", days: ["2026-11-01"], trackedBrand: "Peakfuel" }, registry);
  const owned = result.rows.find((r) => r.metricKey.metric === "owned_visibility")!;
  assert.equal(owned.value.kind, "not_measured");
});
