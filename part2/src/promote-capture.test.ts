import { test } from "node:test";
import assert from "node:assert/strict";
import { openCaptureStore } from "./capture-store.ts";
import { openTierBStore } from "./tier-b-store.ts";
import { openCoverageTable } from "./coverage-table.ts";
import { promoteAllPendingCaptures } from "./promote-capture.ts";

function page(total: number, hasNext: boolean, results: unknown[]) {
  return JSON.stringify({ store_id: "S01", keyword: "oats", day: "2026-11-01", total, has_next: hasNext, results });
}

function item(position: number, productId: string) {
  return { position, product_id: productId, title: "t", brand: "Peakfuel", price: 100, mrp: 100, in_stock: true, sponsored: false };
}

// Regression test for a real bug found by code review: a page could be promoted while a
// sibling page hadn't been crawled yet (no Tier A row = assembled count null = the
// total-mismatch check silently skipped), and once promoted, it was never revisited when
// that sibling arrived later and would have revealed a real mismatch.
test("a page whose sibling hasn't been crawled yet is deferred, not promoted prematurely, and gets the correct verdict once the sibling arrives", () => {
  const captureStore = openCaptureStore(":memory:");
  const tierBStore = openTierBStore(":memory:");
  const coverageTable = openCoverageTable(":memory:");

  // Run 1: only page 1 of a 3-page cell (total=20) exists. Page 2/3 haven't been crawled.
  captureStore.recordOutcome({
    storeId: "S01",
    keyword: "oats",
    day: "2026-11-01",
    page: 1,
    status: "success",
    httpStatus: 200,
    failureReason: null,
    hasNext: true,
    total: 20,
    rawResponse: page(20, true, [item(1, "P001")]),
  });

  promoteAllPendingCaptures(captureStore, tierBStore, coverageTable);
  assert.equal(tierBStore.getPageOutcome({ storeId: "S01", keyword: "oats", day: "2026-11-01", page: 1 }), null, "page 1 must be deferred, not promoted, while a sibling is still missing");

  // Run 2: page 2 and page 3 arrive. Their combined item count (1 + 8 + 4 = 13) doesn't
  // match page 1's declared total of 20 -- a real total_mismatch, only knowable now that
  // every sibling has been attempted.
  captureStore.recordOutcome({
    storeId: "S01",
    keyword: "oats",
    day: "2026-11-01",
    page: 2,
    status: "success",
    httpStatus: 200,
    failureReason: null,
    hasNext: true,
    total: 20,
    rawResponse: page(20, true, Array.from({ length: 8 }, (_, i) => item(i + 9, `P1${i}`))),
  });
  captureStore.recordOutcome({
    storeId: "S01",
    keyword: "oats",
    day: "2026-11-01",
    page: 3,
    status: "success",
    httpStatus: 200,
    failureReason: null,
    hasNext: false,
    total: 20,
    rawResponse: page(20, false, Array.from({ length: 4 }, (_, i) => item(i + 17, `P2${i}`))),
  });

  promoteAllPendingCaptures(captureStore, tierBStore, coverageTable);
  const page1Outcome = tierBStore.getPageOutcome({ storeId: "S01", keyword: "oats", day: "2026-11-01", page: 1 });
  assert.equal(page1Outcome, "rejected", "page 1 must now be reconsidered and correctly rejected for the real total mismatch, not left silently promoted from an earlier incomplete run");

  captureStore.close();
  tierBStore.close();
  coverageTable.close();
});
