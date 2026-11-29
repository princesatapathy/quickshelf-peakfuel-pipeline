import { test } from "node:test";
import assert from "node:assert/strict";
import { isCompositionAnomalous } from "./composition-anomaly.ts";

test("sponsored-slot share matching its own rolling baseline is not anomalous", () => {
  const history = [0.08, 0.09, 0.07, 0.08, 0.08];
  const result = isCompositionAnomalous("Peakfuel", history, 0.08);
  assert.equal(result.anomalous, false);
});

test("one brand's share jumping sharply above its own baseline is anomalous, naming the brand", () => {
  const history = [0.3, 0.32, 0.28, 0.3, 0.31];
  const result = isCompositionAnomalous("Brawn", history, 0.7);
  assert.equal(result.anomalous, true);
  assert.equal(result.brand, "Brawn");
});

test("normal day-to-day fluctuation within the baseline's own noise is not flagged", () => {
  const history = [0.3, 0.32, 0.28, 0.31, 0.29];
  const result = isCompositionAnomalous("Brawn", history, 0.32);
  assert.equal(result.anomalous, false);
});

test("Peakfuel's real ~8% baseline is not flagged, even though it is far from a naive 16.7% equal-split expectation", () => {
  const history = [0.08, 0.09, 0.07, 0.08, 0.08];
  const result = isCompositionAnomalous("Peakfuel", history, 0.08);
  assert.equal(result.anomalous, false);
});

test("no prior history at all means nothing to compare against, so it is not anomalous", () => {
  const result = isCompositionAnomalous("Peakfuel", [], 0.08);
  assert.equal(result.anomalous, false);
});
