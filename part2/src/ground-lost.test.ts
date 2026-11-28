import { test } from "node:test";
import assert from "node:assert/strict";
import { rankGroundLost, type CellDelta } from "./ground-lost.ts";

function delta(overrides: Partial<CellDelta>): CellDelta {
  return { storeId: "S01", keyword: "protein bar", city: "Bengaluru", deltaSharePct: -1, weightedImpact: -1, ...overrides };
}

test("all gains / no losses returns empty", () => {
  const result = rankGroundLost([delta({ deltaSharePct: 2 }), delta({ deltaSharePct: 0 })], 5);
  assert.deepEqual(result, []);
});

test("mixed gains and losses returns only the losses", () => {
  const loss = delta({ keyword: "oats", deltaSharePct: -3, weightedImpact: -3 });
  const gain = delta({ keyword: "muesli", deltaSharePct: 2, weightedImpact: 2 });
  const result = rankGroundLost([gain, loss], 5);
  assert.deepEqual(result, [loss]);
});

test("multiple losses are sorted biggest-impact-first", () => {
  const small = delta({ keyword: "oats", weightedImpact: -1 });
  const big = delta({ keyword: "protein bar", weightedImpact: -9 });
  const medium = delta({ keyword: "muesli", weightedImpact: -4 });
  const result = rankGroundLost([small, big, medium], 5);
  assert.deepEqual(result.map((d) => d.keyword), ["protein bar", "muesli", "oats"]);
});

test("more losses than topN are truncated to exactly topN", () => {
  const losses = [-1, -2, -3, -4, -5].map((weightedImpact) => delta({ weightedImpact }));
  const result = rankGroundLost(losses, 2);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map((d) => d.weightedImpact), [-5, -4]);
});

test("empty input returns empty output", () => {
  assert.deepEqual(rankGroundLost([], 5), []);
});
