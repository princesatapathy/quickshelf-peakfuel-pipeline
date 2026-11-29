import { test } from "node:test";
import assert from "node:assert/strict";
import { createCitationRegistry } from "./row-citation-registry.ts";
import { getGroundLostBreakdownFromDrops } from "./get-ground-lost-breakdown.ts";

test("mints drop_magnitude+drop_cause pair per drop", () => {
  const registry = createCitationRegistry();
  const anomalyRowByCellKey = new Map();
  const result = getGroundLostBreakdownFromDrops(
    [{ cellKey: "S01|protein bar", weight: 1, dropMagnitude: 10, cause: "unknown" as const }],
    anomalyRowByCellKey,
    registry,
  );
  assert.equal(result.length, 2);
  assert.ok(result.some((r) => r.metricKey.metric === "drop_magnitude"));
  assert.ok(result.some((r) => r.metricKey.metric === "drop_cause"));
});

test("a competitor_push/stockout cause carries relatedEventRowId pointing at the matching anomaly-event row", () => {
  const registry = createCitationRegistry();
  const anomalyRowByCellKey = new Map([["S01|protein bar", "r_5"]]);
  const result = getGroundLostBreakdownFromDrops(
    [{ cellKey: "S01|protein bar", weight: 1, dropMagnitude: 10, cause: "competitor_push" as const }],
    anomalyRowByCellKey,
    registry,
  );
  const causeRow = result.find((r) => r.metricKey.metric === "drop_cause")!;
  assert.equal(causeRow.relatedEventRowId, "r_5");
});

test("an unknown-cause drop carries no relatedEventRowId", () => {
  const registry = createCitationRegistry();
  const anomalyRowByCellKey = new Map();
  const result = getGroundLostBreakdownFromDrops(
    [{ cellKey: "S01|protein bar", weight: 1, dropMagnitude: 10, cause: "unknown" as const }],
    anomalyRowByCellKey,
    registry,
  );
  const causeRow = result.find((r) => r.metricKey.metric === "drop_cause")!;
  assert.equal(causeRow.relatedEventRowId, undefined);
});
