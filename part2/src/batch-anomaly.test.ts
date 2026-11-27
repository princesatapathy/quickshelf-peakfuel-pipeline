import { test } from "node:test";
import assert from "node:assert/strict";
import { isBatchCorrupted, type BatchItem } from "./batch-anomaly.ts";

function makeBatch(overrides: Partial<BatchItem>[] = []): BatchItem[] {
  return Array.from({ length: 8 }, (_, i) => {
    const base: BatchItem = {
      position: i + 1,
      productId: `P00${i + 1}`,
      title: `Product ${i + 1}`,
      brand: i === 0 ? "Peakfuel" : "Brawn",
      price: 500,
      mrp: 500,
      inStock: true,
      sponsored: i === 0 || i === 4,
    };
    return { ...base, ...(overrides[i] ?? {}) };
  });
}

test("an ordinary day with a small fraction of items shifted is not corrupted", () => {
  const prior = makeBatch();
  const current = makeBatch([{ price: 0 }]);
  assert.equal(isBatchCorrupted(current, prior), false);
});

test("mass zero-pricing across an implausibly large share of the batch is corrupted", () => {
  const prior = makeBatch();
  const current = makeBatch([{}, { price: 0 }, { price: 0 }, { price: 0 }, { price: 0 }, { price: 0 }, { price: 0 }, {}]);
  assert.equal(isBatchCorrupted(current, prior), true);
});

test("a real correlated business event (Brawn push: sponsored flip + organic reorder) is not flagged", () => {
  const prior = makeBatch();
  const current = makeBatch([
    { sponsored: true, position: 5 },
    { sponsored: false, position: 1 },
    { position: 2 },
    { position: 3 },
    { sponsored: true, position: 1 },
    { position: 4 },
    { position: 6 },
    { position: 7 },
  ]);
  assert.equal(isBatchCorrupted(current, prior), false);
});

test("sponsored/position changed for 100% of items with everything else constant is not flagged (structural exclusion)", () => {
  const prior = makeBatch();
  const current = makeBatch(prior.map((item, i) => ({ sponsored: !item.sponsored, position: 8 - i })));
  assert.equal(isBatchCorrupted(current, prior), false);
});
