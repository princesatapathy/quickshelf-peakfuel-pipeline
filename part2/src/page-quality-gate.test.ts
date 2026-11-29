import { test } from "node:test";
import assert from "node:assert/strict";
import { assessPageQuality } from "./page-quality-gate.ts";
import type { ParsedSearchPage, ParsedSearchResultItem } from "./quickshelf-parser.ts";

function item(position: number): ParsedSearchResultItem {
  return { position, productId: `P${position}`, title: "t", brand: "b", price: 100, mrp: 100, inStock: true, sponsored: false };
}

function page(overrides: Partial<Extract<ParsedSearchPage, { isSoftFailure: false }>>): ParsedSearchPage {
  return {
    isSoftFailure: false,
    storeId: "S01",
    keyword: "oats",
    day: "2026-11-05",
    page: 3,
    total: 20,
    hasNext: false,
    results: [item(17), item(18), item(19), item(20)],
    ...overrides,
  };
}

test("normal final page, all consistent, siblings all success -> passes", () => {
  const result = assessPageQuality(page({}), 20);
  assert.deepEqual(result, { passed: true });
});

test("isSoftFailure -> rejected missing_total", () => {
  const softFailure: ParsedSearchPage = { isSoftFailure: true, storeId: "S01", keyword: "oats", day: "2026-11-05", page: 1 };
  const result = assessPageQuality(softFailure, null);
  assert.deepEqual(result, { passed: false, reason: "missing_total" });
});

test("hasNext disagrees with page*8 vs total -> rejected has_next_mismatch", () => {
  // page 3, total 20: page*8=24 >= 20, so hasNext should be false. Declaring true is a mismatch.
  const wrongTrue = assessPageQuality(page({ hasNext: true }), null);
  assert.deepEqual(wrongTrue, { passed: false, reason: "has_next_mismatch" });

  // page 1, total 20: page*8=8 < 20, so hasNext should be true. Declaring false is a mismatch.
  const wrongFalse = assessPageQuality(
    page({ page: 1, hasNext: false, results: [item(1), item(2), item(3), item(4), item(5), item(6), item(7), item(8)] }),
    null,
  );
  assert.deepEqual(wrongFalse, { passed: false, reason: "has_next_mismatch" });
});

test("non-contiguous/duplicate/out-of-order positions -> rejected non_contiguous_positions", () => {
  const gap = assessPageQuality(page({ results: [item(17), item(19), item(20)] }), null);
  assert.deepEqual(gap, { passed: false, reason: "non_contiguous_positions" });

  const duplicate = assessPageQuality(page({ results: [item(17), item(17), item(19), item(20)] }), null);
  assert.deepEqual(duplicate, { passed: false, reason: "non_contiguous_positions" });

  const outOfOrder = assessPageQuality(page({ results: [item(18), item(17), item(19), item(20)] }), null);
  assert.deepEqual(outOfOrder, { passed: false, reason: "non_contiguous_positions" });
});

test("final page, siblings all success, assembled count != total -> rejected total_mismatch", () => {
  const result = assessPageQuality(page({}), 19);
  assert.deepEqual(result, { passed: false, reason: "total_mismatch" });
});

test("final page, siblings all success, assembled count == total -> passes (control)", () => {
  const result = assessPageQuality(page({}), 20);
  assert.deepEqual(result, { passed: true });
});

test("assembled count is null (incomplete or a sibling failed) -> passes, check 4 skipped", () => {
  const result = assessPageQuality(page({ hasNext: false }), null);
  assert.deepEqual(result, { passed: true });
});

test("empty page (total=0) -> passes", () => {
  const emptyPage = page({ page: 1, total: 0, hasNext: false, results: [] });
  const result = assessPageQuality(emptyPage, 0);
  assert.deepEqual(result, { passed: true });
});
