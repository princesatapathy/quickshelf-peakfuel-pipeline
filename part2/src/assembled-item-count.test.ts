import { test } from "node:test";
import assert from "node:assert/strict";
import { computeAssembledItemCount } from "./assembled-item-count.ts";

test("all siblings success sums correctly", () => {
  const result = computeAssembledItemCount(
    [
      { page: 1, status: "success", resultCount: 8 },
      { page: 2, status: "success", resultCount: 8 },
      { page: 3, status: "success", resultCount: 4 },
    ],
    20,
  );
  assert.equal(result, 20);
});

test("any sibling dead or failed returns null, regardless of the others", () => {
  const deadSibling = computeAssembledItemCount(
    [
      { page: 1, status: "success", resultCount: 8 },
      { page: 2, status: "dead", resultCount: 0 },
      { page: 3, status: "success", resultCount: 4 },
    ],
    20,
  );
  assert.equal(deadSibling, null);

  const failedSibling = computeAssembledItemCount(
    [
      { page: 1, status: "success", resultCount: 8 },
      { page: 2, status: "failed", resultCount: 0 },
      { page: 3, status: "success", resultCount: 4 },
    ],
    20,
  );
  assert.equal(failedSibling, null);
});

test("total: 0 gives the correct empty-range result", () => {
  const result = computeAssembledItemCount([{ page: 1, status: "success", resultCount: 0 }], 0);
  assert.equal(result, 0);
});
