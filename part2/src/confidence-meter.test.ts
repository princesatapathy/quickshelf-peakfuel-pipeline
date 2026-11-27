import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePageDisplay, summarizeCellConfidence } from "./confidence-meter.ts";

test("fresh row for displayDay is shown Live at confidence 100", () => {
  const result = resolvePageDisplay("2026-11-09", { day: "2026-11-09", data: "today" }, []);
  assert.deepEqual(result, { value: "today", label: "Live", confidence: 100, sourceDay: "2026-11-09" });
});

test("no fresh row, nearest prior successful row is 1 day back, confidence 52", () => {
  const result = resolvePageDisplay("2026-11-09", null, [{ day: "2026-11-08", data: "yesterday" }]);
  assert.deepEqual(result, { value: "yesterday", label: "2026-11-08", confidence: 52, sourceDay: "2026-11-08" });
});

test("no fresh row, nearest prior successful row is 2 days back, confidence 4", () => {
  const result = resolvePageDisplay("2026-11-09", null, [{ day: "2026-11-07", data: "two-ago" }]);
  assert.deepEqual(result, { value: "two-ago", label: "2026-11-07", confidence: 4, sourceDay: "2026-11-07" });
});

test("no fresh row, nearest prior successful row is 3+ days back, confidence clamps to 0 (hard cutoff)", () => {
  const result = resolvePageDisplay("2026-11-09", null, [{ day: "2026-11-06", data: "three-ago" }]);
  assert.deepEqual(result, { value: null, label: "not yet measured", confidence: 0, sourceDay: null });
});

test("no fresh row and no prior successful row has ever existed, hard cutoff immediately", () => {
  const result = resolvePageDisplay("2026-11-09", null, []);
  assert.deepEqual(result, { value: null, label: "not yet measured", confidence: 0, sourceDay: null });
});

test("regression guard: confidence is derived only from day keys, never from any wall-clock field", () => {
  // DayKeyedRow carries no captured_at field at all -- the type itself excludes wall-clock data,
  // so a 1-day day-key gap yields 52 regardless of what real-world instant the rows were written at.
  const result = resolvePageDisplay("2026-11-09", null, [{ day: "2026-11-08", data: "yesterday" }]);
  assert.equal(result.confidence, 52);
});

test("cell rollup: all pages Live (100 each) -> rollup 100, not mixed", () => {
  const pages = [
    { value: "a", label: "Live", confidence: 100, sourceDay: "2026-11-09" },
    { value: "b", label: "Live", confidence: 100, sourceDay: "2026-11-09" },
  ];
  assert.deepEqual(summarizeCellConfidence(pages), { confidence: 100, mixed: false });
});

test("cell rollup: all pages equally stale -> rollup at that value, not mixed", () => {
  const pages = [
    { value: "a", label: "2026-11-08", confidence: 52, sourceDay: "2026-11-08" },
    { value: "b", label: "2026-11-08", confidence: 52, sourceDay: "2026-11-08" },
  ];
  assert.deepEqual(summarizeCellConfidence(pages), { confidence: 52, mixed: false });
});

test("cell rollup: one page Live, rest stale -> rollup is the minimum (stale) value, mixed", () => {
  const pages = [
    { value: "a", label: "Live", confidence: 100, sourceDay: "2026-11-09" },
    { value: "b", label: "2026-11-08", confidence: 52, sourceDay: "2026-11-08" },
  ];
  assert.deepEqual(summarizeCellConfidence(pages), { confidence: 52, mixed: true });
});

test("cell rollup: one page at hard cutoff mixed with pages that have real confidence -> rollup 0, mixed", () => {
  const pages = [
    { value: null, label: "not yet measured", confidence: 0, sourceDay: null },
    { value: "b", label: "2026-11-08", confidence: 52, sourceDay: "2026-11-08" },
  ];
  assert.deepEqual(summarizeCellConfidence(pages), { confidence: 0, mixed: true });
});
