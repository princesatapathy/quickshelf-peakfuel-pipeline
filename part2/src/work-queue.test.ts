import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkQueue, derivePageCountFromTotal, type WorkCell } from "./work-queue.ts";

const fullGrid: WorkCell[] = [
  { storeId: "S01", keyword: "protein bar", day: "2026-11-01", page: 1 },
  { storeId: "S01", keyword: "protein bar", day: "2026-11-02", page: 1 },
  { storeId: "S02", keyword: "protein bar", day: "2026-11-01", page: 1 },
];

function cellKey(cell: WorkCell): string {
  return `${cell.storeId}|${cell.keyword}|${cell.day}|${cell.page}`;
}

test("empty done-set — the whole grid is returned untouched", () => {
  const remaining = buildWorkQueue(fullGrid, new Set());
  assert.deepEqual(remaining, fullGrid);
});

test("full done-set — every grid cell already done leaves nothing to enqueue", () => {
  const doneKeys = new Set(fullGrid.map(cellKey));
  const remaining = buildWorkQueue(fullGrid, doneKeys);
  assert.deepEqual(remaining, []);
});

test("partial done-set — only the cells not yet done are returned", () => {
  const doneKeys = new Set([cellKey(fullGrid[0])]);
  const remaining = buildWorkQueue(fullGrid, doneKeys);
  assert.deepEqual(remaining, [fullGrid[1], fullGrid[2]]);
});

test("a stale done-key matching nothing in the current grid is tolerated, not an error", () => {
  const doneKeys = new Set(["S99|nonexistent keyword|2099-01-01|1"]);
  const remaining = buildWorkQueue(fullGrid, doneKeys);
  assert.deepEqual(remaining, fullGrid);
});

test("derivePageCountFromTotal derives how many pages (capped at 3) a given total spans at 8 results per page", () => {
  assert.equal(derivePageCountFromTotal(8), 1);
  assert.equal(derivePageCountFromTotal(9), 2);
  assert.equal(derivePageCountFromTotal(20), 3);
  assert.equal(derivePageCountFromTotal(30), 3);
  assert.equal(derivePageCountFromTotal(0), 0);
});
