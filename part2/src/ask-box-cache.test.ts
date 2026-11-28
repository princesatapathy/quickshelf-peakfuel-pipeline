import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTierBStore } from "./tier-b-store.ts";
import { openAskBoxCache, type CachedAnswer } from "./ask-box-cache.ts";

function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), "ask-box-cache-test-")), "captures.db");
}

function sampleAnswer(): CachedAnswer {
  return { answerText: "Peakfuel lost ground to Brawn in Bengaluru.", citedRowIds: ["r_1", "r_2"], verificationLabel: "fully_verified" };
}

test("get() on an empty cache returns null", () => {
  const cache = openAskBoxCache(":memory:");
  assert.equal(cache.get("How are we doing?", "0"), null);
  cache.close();
});

test("set() then get() with the exact same (questionText, dataVersion) returns the cached answer", () => {
  const cache = openAskBoxCache(":memory:");
  cache.set("How are we doing?", "3", sampleAnswer());
  assert.deepEqual(cache.get("How are we doing?", "3"), sampleAnswer());
  cache.close();
});

test("the same questionText but a different dataVersion is a miss", () => {
  const cache = openAskBoxCache(":memory:");
  cache.set("How are we doing?", "3", sampleAnswer());
  assert.equal(cache.get("How are we doing?", "4"), null);
  cache.close();
});

test("a different questionText with the same dataVersion is a miss, even if very similar", () => {
  const cache = openAskBoxCache(":memory:");
  cache.set("How are we doing?", "3", sampleAnswer());
  assert.equal(cache.get("how are we doing", "3"), null);
  cache.close();
});

test("set() called twice for the same key overwrites cleanly, no error", () => {
  const cache = openAskBoxCache(":memory:");
  cache.set("How are we doing?", "3", sampleAnswer());
  const secondAnswer: CachedAnswer = { answerText: "updated", citedRowIds: ["r_9"], verificationLabel: "unverified" };
  cache.set("How are we doing?", "3", secondAnswer);
  assert.deepEqual(cache.get("How are we doing?", "3"), secondAnswer);
  cache.close();
});

test("computeDataVersion changes after a new tier_b_pages row lands, stable otherwise", () => {
  const dbPath = tempDbPath();
  const tierBStore = openTierBStore(dbPath);
  const cache = openAskBoxCache(dbPath);

  const before = cache.computeDataVersion();
  const beforeAgain = cache.computeDataVersion();
  assert.equal(before, beforeAgain);

  tierBStore.promotePage(
    { storeId: "S01", keyword: "oats", day: "2026-11-01", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false },
    [{ position: 1, productId: "P001", title: "t", brand: "Peakfuel", price: 100, mrp: 100, inStock: true, sponsored: false }],
  );
  const after = cache.computeDataVersion();
  assert.notEqual(after, before);

  tierBStore.close();
  cache.close();
});
