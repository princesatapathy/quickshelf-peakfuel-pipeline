import { test } from "node:test";
import assert from "node:assert/strict";
import { openReferenceDataStore } from "./reference-data.ts";

test("saveStores then getStores round-trips the full store objects", () => {
  const store = openReferenceDataStore(":memory:");
  store.saveStores([
    { storeId: "S01", name: "Koramangala", city: "Bengaluru", lat: 12.9352, lng: 77.6245 },
    { storeId: "S08", name: "Kothrud", city: "Pune", lat: 18.5074, lng: 73.8077 },
  ]);

  const stores = store.getStores();
  assert.equal(stores.length, 2);
  assert.deepEqual(
    stores.find((s) => s.storeId === "S01"),
    { storeId: "S01", name: "Koramangala", city: "Bengaluru", lat: 12.9352, lng: 77.6245 },
  );
  store.close();
});

test("saveKeywords then getKeywords round-trips monthlySearches", () => {
  const store = openReferenceDataStore(":memory:");
  store.saveKeywords([
    { keyword: "protein bar", monthlySearches: 92000 },
    { keyword: "matcha powder", monthlySearches: 2400 },
  ]);

  const keywords = store.getKeywords();
  assert.equal(keywords.length, 2);
  assert.deepEqual(keywords.find((k) => k.keyword === "matcha powder"), { keyword: "matcha powder", monthlySearches: 2400 });
  store.close();
});

test("saveStores is idempotent on a repeat call with the same data", () => {
  const store = openReferenceDataStore(":memory:");
  const stores = [{ storeId: "S01", name: "Koramangala", city: "Bengaluru", lat: 12.9352, lng: 77.6245 }];
  store.saveStores(stores);
  store.saveStores(stores);
  assert.equal(store.getStores().length, 1);
  store.close();
});
