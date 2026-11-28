import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuickshelfSearchResponse } from "./quickshelf-parser.ts";

const basePayload = {
  store_id: "S01",
  keyword: "protein bar",
  day: "2026-11-05",
  page: 1,
  total: 20,
  has_next: true,
  results: [
    { position: 1, product_id: "P014", title: "Cocobloom Protein Bar", brand: "Cocobloom", price: 85, mrp: 95, in_stock: true, sponsored: true },
    { position: 2, product_id: "P001", title: "Peakfuel Chocolate Protein Bar Small", brand: "Peakfuel", price: 120, mrp: 130, in_stock: false, sponsored: false },
  ],
};

test("field passthrough — each result's product_id/title/brand/price/mrp survive unchanged", () => {
  const parsed = parseQuickshelfSearchResponse(basePayload);
  assert.equal(parsed.isSoftFailure, false);
  if (parsed.isSoftFailure) return;
  assert.equal(parsed.results[0].productId, "P014");
  assert.equal(parsed.results[0].title, "Cocobloom Protein Bar");
  assert.equal(parsed.results[0].brand, "Cocobloom");
  assert.equal(parsed.results[0].price, 85);
  assert.equal(parsed.results[0].mrp, 95);
});

test("position stays 1-indexed exactly as QuickShelf returns it — never renumbered", () => {
  const parsed = parseQuickshelfSearchResponse(basePayload);
  assert.equal(parsed.isSoftFailure, false);
  if (parsed.isSoftFailure) return;
  assert.equal(parsed.results[0].position, 1);
  assert.equal(parsed.results[1].position, 2);
});

test("total and has_next pass through verbatim", () => {
  const parsed = parseQuickshelfSearchResponse(basePayload);
  assert.equal(parsed.isSoftFailure, false);
  if (parsed.isSoftFailure) return;
  assert.equal(parsed.total, 20);
  assert.equal(parsed.hasNext, true);
});

test("legitimate empty result — total:0, results:[] is not a soft failure", () => {
  const parsed = parseQuickshelfSearchResponse({
    store_id: "S09",
    keyword: "matcha powder",
    day: "2026-11-05",
    page: 1,
    total: 0,
    has_next: false,
    results: [],
  });
  assert.equal(parsed.isSoftFailure, false);
  if (parsed.isSoftFailure) return;
  assert.equal(parsed.total, 0);
  assert.deepEqual(parsed.results, []);
});

test("soft failure — missing total key is flagged distinctly from a legitimate empty result", () => {
  const parsed = parseQuickshelfSearchResponse({
    store_id: "S01",
    keyword: "protein bar",
    day: "2026-11-05",
    page: 1,
    has_next: false,
    results: [],
  });
  assert.equal(parsed.isSoftFailure, true);
});

test("sponsored and in_stock are independent flags, not coupled to each other", () => {
  const parsed = parseQuickshelfSearchResponse(basePayload);
  assert.equal(parsed.isSoftFailure, false);
  if (parsed.isSoftFailure) return;
  assert.equal(parsed.results[0].sponsored, true);
  assert.equal(parsed.results[0].inStock, true);
  assert.equal(parsed.results[1].sponsored, false);
  assert.equal(parsed.results[1].inStock, false);
});

test("store_id passes through verbatim — no alias resolution inside the parser", () => {
  const parsed = parseQuickshelfSearchResponse({ ...basePayload, store_id: "S07" });
  assert.equal(parsed.isSoftFailure, false);
  if (parsed.isSoftFailure) return;
  assert.equal(parsed.storeId, "S07");
});
