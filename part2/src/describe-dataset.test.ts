import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openReferenceDataStore } from "./reference-data.ts";
import { describeDataset } from "./describe-dataset.ts";

function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), "describe-dataset-test-")), "captures.db");
}

function seedReferenceData(dbPath: string) {
  const store = openReferenceDataStore(dbPath);
  store.saveStores([
    { storeId: "S03", name: "Indiranagar", city: "Bengaluru", lat: 12.9784, lng: 77.6408 },
    { storeId: "S07", name: "Indiranagar 100ft Rd", city: "Bengaluru", lat: 12.9784, lng: 77.6408 },
    { storeId: "S08", name: "Kothrud", city: "Pune", lat: 18.5074, lng: 73.8077 },
  ]);
  store.saveKeywords([
    { keyword: "protein bar", monthlySearches: 92000 },
    { keyword: "matcha powder", monthlySearches: 2400 },
  ]);
  store.close();
}

test("dedupes S07/S03 into one entry with aliases", () => {
  const dbPath = tempDbPath();
  seedReferenceData(dbPath);
  const dataset = describeDataset(dbPath);
  const indiranagar = dataset.stores.find((s) => s.storeId === "S03");
  assert.ok(indiranagar);
  assert.deepEqual(indiranagar!.aliases.map((a) => a.id), ["S07"]);
  assert.equal(dataset.stores.some((s) => s.storeId === "S07"), false);
});

test("returns every real keyword", () => {
  const dbPath = tempDbPath();
  seedReferenceData(dbPath);
  const dataset = describeDataset(dbPath);
  assert.deepEqual(
    dataset.keywords.map((k) => k.keyword).sort(),
    ["matcha powder", "protein bar"],
  );
});

test("store order is deterministic", () => {
  const dbPath = tempDbPath();
  seedReferenceData(dbPath);
  const first = describeDataset(dbPath);
  const second = describeDataset(dbPath);
  assert.deepEqual(first.stores.map((s) => s.storeId), second.stores.map((s) => s.storeId));
  assert.deepEqual(first.stores.map((s) => s.storeId), ["S03", "S08"]);
});
