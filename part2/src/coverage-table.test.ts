import { test } from "node:test";
import assert from "node:assert/strict";
import { openCoverageTable } from "./coverage-table.ts";

test("first-ever outcome is a success -> consecutive_failures 0, last_success_day set", () => {
  const table = openCoverageTable(":memory:");
  table.recordOutcome("S01", "oats", "2026-11-01", "success");

  const coverage = table.getCoverage("S01", "oats");
  assert.deepEqual(coverage, { consecutiveFailures: 0, lastSuccessDay: "2026-11-01", lastUpdatedDay: "2026-11-01" });
  table.close();
});

test("a success after N failures resets consecutive_failures to 0 and updates last_success_day", () => {
  const table = openCoverageTable(":memory:");
  table.recordOutcome("S01", "oats", "2026-11-01", "failure");
  table.recordOutcome("S01", "oats", "2026-11-02", "failure");
  table.recordOutcome("S01", "oats", "2026-11-03", "success");

  const coverage = table.getCoverage("S01", "oats");
  assert.deepEqual(coverage, { consecutiveFailures: 0, lastSuccessDay: "2026-11-03", lastUpdatedDay: "2026-11-03" });
  table.close();
});

test("a failure increments consecutive_failures without touching last_success_day", () => {
  const table = openCoverageTable(":memory:");
  table.recordOutcome("S01", "oats", "2026-11-01", "success");
  table.recordOutcome("S01", "oats", "2026-11-02", "failure");
  table.recordOutcome("S01", "oats", "2026-11-03", "failure");

  const coverage = table.getCoverage("S01", "oats");
  assert.deepEqual(coverage, { consecutiveFailures: 2, lastSuccessDay: "2026-11-01", lastUpdatedDay: "2026-11-03" });
  table.close();
});

test("last_updated_day always reflects the latest day processed, regardless of outcome", () => {
  const table = openCoverageTable(":memory:");
  table.recordOutcome("S01", "oats", "2026-11-05", "success");
  table.recordOutcome("S01", "oats", "2026-11-06", "failure");

  const coverage = table.getCoverage("S01", "oats");
  assert.equal(coverage?.lastUpdatedDay, "2026-11-06");
  table.close();
});

test("rebuildFromScratch computes correct per-cell consecutive counts from a day-ordered aggregate list", () => {
  const table = openCoverageTable(":memory:");
  table.rebuildFromScratch([
    { storeId: "S01", keyword: "oats", day: "2026-11-01", outcome: "failure" },
    { storeId: "S01", keyword: "oats", day: "2026-11-02", outcome: "failure" },
    { storeId: "S01", keyword: "oats", day: "2026-11-03", outcome: "success" },
    { storeId: "S02", keyword: "granola", day: "2026-11-01", outcome: "success" },
  ]);

  assert.deepEqual(table.getCoverage("S01", "oats"), { consecutiveFailures: 0, lastSuccessDay: "2026-11-03", lastUpdatedDay: "2026-11-03" });
  assert.deepEqual(table.getCoverage("S02", "granola"), { consecutiveFailures: 0, lastSuccessDay: "2026-11-01", lastUpdatedDay: "2026-11-01" });
  table.close();
});

test("rebuildFromScratch run twice with the same input gives the same result, not a doubled one", () => {
  const table = openCoverageTable(":memory:");
  const outcomes: Parameters<typeof table.rebuildFromScratch>[0] = [
    { storeId: "S01", keyword: "oats", day: "2026-11-01", outcome: "failure" },
    { storeId: "S01", keyword: "oats", day: "2026-11-02", outcome: "failure" },
  ];

  table.rebuildFromScratch(outcomes);
  table.rebuildFromScratch(outcomes);

  assert.deepEqual(table.getCoverage("S01", "oats"), { consecutiveFailures: 2, lastSuccessDay: null, lastUpdatedDay: "2026-11-02" });
  table.close();
});
