import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dedupeStoresByLocation,
  computeCellVisibility,
  computeWeightedVisibilityRollup,
  computeGroundLost,
  computeVisibilityTrendSeries,
  resolveDailyStockStatus,
  detectSustainedStockout,
  detectStockTransitions,
  detectSustainedSponsoredDominance,
  detectSponsoredDominanceOnsets,
  attributeGroundLostCause,
  computeHeadline,
} from "./visibility-metrics.ts";

test("two stores sharing identical (lat,lng) map to the same canonical id, first-seen wins", () => {
  const stores = [
    { storeId: "S03", lat: 12.9784, lng: 77.6408 },
    { storeId: "S07", lat: 12.9784, lng: 77.6408 },
  ];
  const canonical = dedupeStoresByLocation(stores);
  assert.equal(canonical.get("S03"), "S03");
  assert.equal(canonical.get("S07"), "S03");
});

test("a store with unique coordinates maps to itself", () => {
  const stores = [
    { storeId: "S01", lat: 12.9352, lng: 77.6245 },
    { storeId: "S08", lat: 18.5074, lng: 73.8077 },
  ];
  const canonical = dedupeStoresByLocation(stores);
  assert.equal(canonical.get("S01"), "S01");
  assert.equal(canonical.get("S08"), "S08");
});

test("three or more stores sharing coordinates all map to the same single canonical id", () => {
  const stores = [
    { storeId: "S20", lat: 1, lng: 1 },
    { storeId: "S21", lat: 1, lng: 1 },
    { storeId: "S22", lat: 1, lng: 1 },
  ];
  const canonical = dedupeStoresByLocation(stores);
  assert.equal(canonical.get("S20"), "S20");
  assert.equal(canonical.get("S21"), "S20");
  assert.equal(canonical.get("S22"), "S20");
});

// computeCellVisibility
test("tracked brand holds some organic slots, no sponsored -> correct organicShare, sponsoredShare 0", () => {
  const items = [
    { brand: "Peakfuel", sponsored: false },
    { brand: "Brawn", sponsored: false },
    { brand: "Peakfuel", sponsored: false },
    { brand: "Grainly", sponsored: true },
    { brand: "Brawn", sponsored: true },
  ];
  const result = computeCellVisibility(items, "Peakfuel");
  assert.equal(result.ownedVisibility, 2 / 3);
  assert.equal(result.rentedVisibility, 0);
});

test("tracked brand holds sponsored slots too -> both shares reflect actual counts", () => {
  const items = [
    { brand: "Peakfuel", sponsored: true },
    { brand: "Peakfuel", sponsored: true },
    { brand: "Brawn", sponsored: false },
  ];
  const result = computeCellVisibility(items, "Peakfuel");
  assert.equal(result.ownedVisibility, 0);
  assert.equal(result.rentedVisibility, 1);
});

test("tracked brand absent entirely (matcha case) -> both shares a real 0", () => {
  const items = [
    { brand: "Cocobloom", sponsored: false },
    { brand: "FitFolk", sponsored: true },
  ];
  const result = computeCellVisibility(items, "Peakfuel");
  assert.equal(result.ownedVisibility, 0);
  assert.equal(result.rentedVisibility, 0);
});

test("a short page (fewer than 8 total items) uses the page's own actual slot counts, never a fixed 6/2", () => {
  const items = [
    { brand: "Peakfuel", sponsored: false },
    { brand: "Cocobloom", sponsored: true },
  ];
  const result = computeCellVisibility(items, "Peakfuel");
  assert.equal(result.ownedVisibility, 1); // 1 of 1 organic slot, not 1/6
  assert.equal(result.rentedVisibility, 0); // 0 of 1 sponsored slot, not 0/2
});

// computeWeightedVisibilityRollup
test("all points measured -> correct volume-weighted average", () => {
  const points = [
    { cellKey: "a", weight: 3, organicShare: 1, sponsoredShare: 0 },
    { cellKey: "b", weight: 1, organicShare: 0, sponsoredShare: 1 },
  ];
  const result = computeWeightedVisibilityRollup(points);
  assert.equal(result.ownedVisibility, 0.75);
  assert.equal(result.rentedVisibility, 0.25);
  assert.equal(result.measuredWeightFraction, 1);
});

test("some points null -> excluded from numerator AND denominator, never treated as 0", () => {
  const points = [
    { cellKey: "a", weight: 1, organicShare: 1, sponsoredShare: 0 },
    { cellKey: "b", weight: 9, organicShare: null, sponsoredShare: null },
  ];
  const result = computeWeightedVisibilityRollup(points);
  assert.equal(result.ownedVisibility, 1);
  assert.equal(result.rentedVisibility, 0);
  assert.equal(result.measuredWeightFraction, 0.1);
});

test("all points null -> both shares null, measuredWeightFraction 0", () => {
  const points = [{ cellKey: "a", weight: 1, organicShare: null, sponsoredShare: null }];
  const result = computeWeightedVisibilityRollup(points);
  assert.equal(result.ownedVisibility, null);
  assert.equal(result.rentedVisibility, null);
  assert.equal(result.measuredWeightFraction, 0);
});

test("measuredWeightFraction reflects the weighted share of search volume actually measured", () => {
  const points = [
    { cellKey: "a", weight: 5, organicShare: 1, sponsoredShare: 0 },
    { cellKey: "b", weight: 5, organicShare: null, sponsoredShare: null },
  ];
  const result = computeWeightedVisibilityRollup(points);
  assert.equal(result.measuredWeightFraction, 0.5);
});

test("a point with weight 0 doesn't divide-by-zero or skew the average", () => {
  const points = [
    { cellKey: "a", weight: 0, organicShare: 1, sponsoredShare: 1 },
    { cellKey: "b", weight: 1, organicShare: 0, sponsoredShare: 0 },
  ];
  const result = computeWeightedVisibilityRollup(points);
  assert.equal(result.ownedVisibility, 0);
  assert.equal(result.rentedVisibility, 0);
  assert.equal(Number.isNaN(result.ownedVisibility as unknown as number), false);
});

// computeGroundLost
test("a cell measured in both current and baseline, real negative delta -> correct delta and weightedImpact", () => {
  const current = [{ cellKey: "a", weight: 10, organicShare: 0.5, sponsoredShare: 0 }];
  const baseline = [{ cellKey: "a", weight: 10, organicShare: 0.8, sponsoredShare: 0 }];
  const [entry] = computeGroundLost(current, baseline);
  assert.ok(Math.abs((entry.organicShareDelta ?? NaN) - -0.3) < 1e-9);
  assert.ok(Math.abs((entry.weightedImpact ?? NaN) - 3) < 1e-9);
});

test("a cell measured in only one side -> delta and weightedImpact both null", () => {
  const current = [{ cellKey: "a", weight: 10, organicShare: null, sponsoredShare: null }];
  const baseline = [{ cellKey: "a", weight: 10, organicShare: 0.8, sponsoredShare: 0 }];
  const [entry] = computeGroundLost(current, baseline);
  assert.equal(entry.organicShareDelta, null);
  assert.equal(entry.weightedImpact, null);
});

test("output is sorted descending by |weightedImpact|, null-impact entries placed last", () => {
  const current = [
    { cellKey: "small", weight: 1, organicShare: 0.4, sponsoredShare: 0 },
    { cellKey: "big", weight: 1, organicShare: 0.0, sponsoredShare: 0 },
    { cellKey: "unmeasured", weight: 1, organicShare: null, sponsoredShare: null },
  ];
  const baseline = [
    { cellKey: "small", weight: 1, organicShare: 0.5, sponsoredShare: 0 },
    { cellKey: "big", weight: 1, organicShare: 1.0, sponsoredShare: 0 },
    { cellKey: "unmeasured", weight: 1, organicShare: 0.5, sponsoredShare: 0 },
  ];
  const entries = computeGroundLost(current, baseline);
  assert.deepEqual(entries.map((e) => e.cellKey), ["big", "small", "unmeasured"]);
});

test("a cell present in current but absent from baseline entirely -> delta null", () => {
  const current = [{ cellKey: "new", weight: 1, organicShare: 0.5, sponsoredShare: 0 }];
  const baseline: typeof current = [];
  const [entry] = computeGroundLost(current, baseline);
  assert.equal(entry.organicShareDelta, null);
});

// computeVisibilityTrendSeries
test("consecutive fully-measured days -> each delta vs the immediately prior day", () => {
  const series = [
    { day: "2026-11-01", organicShare: 0.5, sponsoredShare: 0, measuredWeightFraction: 1 },
    { day: "2026-11-02", organicShare: 0.6, sponsoredShare: 0, measuredWeightFraction: 1 },
  ];
  const result = computeVisibilityTrendSeries(series);
  assert.equal(result[0].organicDeltaFromPriorMeasuredDay, null);
  assert.ok(Math.abs((result[1].organicDeltaFromPriorMeasuredDay ?? NaN) - 0.1) < 1e-9);
});

test("a null day in the middle: the next measured day compares against the nearest PRIOR measured day", () => {
  const series = [
    { day: "2026-11-01", organicShare: 0.5, sponsoredShare: 0, measuredWeightFraction: 1 },
    { day: "2026-11-02", organicShare: null, sponsoredShare: null, measuredWeightFraction: 0 },
    { day: "2026-11-03", organicShare: 0.7, sponsoredShare: 0, measuredWeightFraction: 1 },
  ];
  const result = computeVisibilityTrendSeries(series);
  assert.ok(Math.abs((result[2].organicDeltaFromPriorMeasuredDay ?? NaN) - 0.2) < 1e-9);
});

test("the series' first day has no prior day -> delta null", () => {
  const series = [{ day: "2026-11-01", organicShare: 0.5, sponsoredShare: 0, measuredWeightFraction: 1 }];
  const result = computeVisibilityTrendSeries(series);
  assert.equal(result[0].organicDeltaFromPriorMeasuredDay, null);
});

test("an all-null series -> every delta null, no crash", () => {
  const series = [
    { day: "2026-11-01", organicShare: null, sponsoredShare: null, measuredWeightFraction: 0 },
    { day: "2026-11-02", organicShare: null, sponsoredShare: null, measuredWeightFraction: 0 },
  ];
  const result = computeVisibilityTrendSeries(series);
  assert.equal(result[0].organicDeltaFromPriorMeasuredDay, null);
  assert.equal(result[1].organicDeltaFromPriorMeasuredDay, null);
});

// resolveDailyStockStatus
test("all sightings false -> false", () => {
  assert.equal(resolveDailyStockStatus([false, false]), false);
});

test("at least one true among mixed sightings -> true", () => {
  assert.equal(resolveDailyStockStatus([false, true, false]), true);
});

test("empty sightings array -> null", () => {
  assert.equal(resolveDailyStockStatus([]), null);
});

// detectSustainedStockout
test("3 consecutive measured OOS days (threshold 3) -> flagged, streak 3", () => {
  const observations = [
    { day: "2026-11-01", inStock: false },
    { day: "2026-11-02", inStock: false },
    { day: "2026-11-03", inStock: false },
  ];
  const result = detectSustainedStockout(observations, 3);
  assert.equal(result.currentlyFlagged, true);
  assert.equal(result.consecutiveOosDays, 3);
});

test("2 OOS days then a measured in-stock day -> not flagged, streak resets to 0", () => {
  const observations = [
    { day: "2026-11-01", inStock: false },
    { day: "2026-11-02", inStock: false },
    { day: "2026-11-03", inStock: true },
  ];
  const result = detectSustainedStockout(observations, 3);
  assert.equal(result.currentlyFlagged, false);
  assert.equal(result.consecutiveOosDays, 0);
});

test("a null day inside an OOS streak doesn't break it but doesn't extend it either", () => {
  const observations = [
    { day: "2026-11-01", inStock: false },
    { day: "2026-11-02", inStock: null },
    { day: "2026-11-03", inStock: false },
    { day: "2026-11-04", inStock: false },
  ];
  const result = detectSustainedStockout(observations, 3);
  assert.equal(result.currentlyFlagged, true);
  assert.equal(result.consecutiveOosDays, 3);
});

test("fewer than the threshold of OOS days at the series' end -> not flagged", () => {
  const observations = [
    { day: "2026-11-01", inStock: false },
    { day: "2026-11-02", inStock: false },
  ];
  const result = detectSustainedStockout(observations, 3);
  assert.equal(result.currentlyFlagged, false);
});

test("an entirely-null series -> not flagged, streak 0", () => {
  const observations = [
    { day: "2026-11-01", inStock: null },
    { day: "2026-11-02", inStock: null },
  ];
  const result = detectSustainedStockout(observations, 3);
  assert.equal(result.currentlyFlagged, false);
  assert.equal(result.consecutiveOosDays, 0);
});

// detectStockTransitions
test("a true->false flip emits in_stock_to_out on that day", () => {
  const observations = [
    { day: "2026-11-01", inStock: true },
    { day: "2026-11-02", inStock: false },
  ];
  const events = detectStockTransitions(observations);
  assert.deepEqual(events, [{ day: "2026-11-02", transition: "in_stock_to_out" }]);
});

test("a false->true flip emits out_to_in_stock", () => {
  const observations = [
    { day: "2026-11-01", inStock: false },
    { day: "2026-11-02", inStock: true },
  ];
  const events = detectStockTransitions(observations);
  assert.deepEqual(events, [{ day: "2026-11-02", transition: "out_to_in_stock" }]);
});

test("a null day doesn't itself emit an event and isn't compared as if it were a value", () => {
  const observations = [
    { day: "2026-11-01", inStock: true },
    { day: "2026-11-02", inStock: null },
    { day: "2026-11-03", inStock: true },
  ];
  const events = detectStockTransitions(observations);
  assert.deepEqual(events, []);
});

test("two flips in the series emit two events in day order", () => {
  const observations = [
    { day: "2026-11-01", inStock: true },
    { day: "2026-11-02", inStock: false },
    { day: "2026-11-03", inStock: true },
  ];
  const events = detectStockTransitions(observations);
  assert.deepEqual(events, [
    { day: "2026-11-02", transition: "in_stock_to_out" },
    { day: "2026-11-03", transition: "out_to_in_stock" },
  ]);
});

// detectSustainedSponsoredDominance
test("3 consecutive days of dominance (threshold 3, minShareOfSlots 0.8) -> flagged", () => {
  const observations = [
    { day: "2026-11-01", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-02", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-03", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
  ];
  const result = detectSustainedSponsoredDominance(observations, 3, 0.8);
  assert.equal(result.currentlyFlagged, true);
  assert.equal(result.dominantBrand, "Brawn");
  assert.equal(result.consecutiveDominantDays, 3);
});

test("2 dominant days then a day below the share threshold -> not flagged, streak resets to 0", () => {
  const observations = [
    { day: "2026-11-01", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-02", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-03", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 1 },
  ];
  const result = detectSustainedSponsoredDominance(observations, 3, 0.8);
  assert.equal(result.currentlyFlagged, false);
  assert.equal(result.consecutiveDominantDays, 0);
});

test("an unmeasured day inside a streak doesn't break it but doesn't extend it either", () => {
  const observations = [
    { day: "2026-11-01", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-02", measured: false, dominantBrand: null, totalSponsoredSlots: 0, dominantBrandSlots: 0 },
    { day: "2026-11-03", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-04", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
  ];
  const result = detectSustainedSponsoredDominance(observations, 3, 0.8);
  assert.equal(result.currentlyFlagged, true);
  assert.equal(result.consecutiveDominantDays, 3);
});

test("fewer than the threshold of dominant days at the end -> not flagged", () => {
  const observations = [
    { day: "2026-11-01", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-02", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
  ];
  const result = detectSustainedSponsoredDominance(observations, 3, 0.8);
  assert.equal(result.currentlyFlagged, false);
});

test("an entirely-unmeasured series -> not flagged, streak 0", () => {
  const observations = [
    { day: "2026-11-01", measured: false, dominantBrand: null, totalSponsoredSlots: 0, dominantBrandSlots: 0 },
    { day: "2026-11-02", measured: false, dominantBrand: null, totalSponsoredSlots: 0, dominantBrandSlots: 0 },
  ];
  const result = detectSustainedSponsoredDominance(observations, 3, 0.8);
  assert.equal(result.currentlyFlagged, false);
  assert.equal(result.consecutiveDominantDays, 0);
});

test("a genuinely measured day with zero sponsored activity breaks the streak, unlike an unmeasured day", () => {
  const observations = [
    { day: "2026-11-01", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-02", measured: true, dominantBrand: null, totalSponsoredSlots: 0, dominantBrandSlots: 0 },
    { day: "2026-11-03", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-04", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
  ];
  const result = detectSustainedSponsoredDominance(observations, 3, 0.8);
  assert.equal(result.currentlyFlagged, false);
  assert.equal(result.consecutiveDominantDays, 0);
});

// detectSponsoredDominanceOnsets
test("streak crosses threshold on day N -> one onset event dated N", () => {
  const observations = [
    { day: "2026-11-01", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-02", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-03", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
  ];
  const onsets = detectSponsoredDominanceOnsets(observations, 3, 0.8);
  assert.deepEqual(onsets, [{ day: "2026-11-03", brand: "Brawn" }]);
});

test("streak continuing past the threshold day emits no additional onset events", () => {
  const observations = [
    { day: "2026-11-01", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-02", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-03", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-04", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
  ];
  const onsets = detectSponsoredDominanceOnsets(observations, 3, 0.8);
  assert.deepEqual(onsets, [{ day: "2026-11-03", brand: "Brawn" }]);
});

test("a second, different brand's streak starting later emits a second onset event", () => {
  const observations = [
    { day: "2026-11-01", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-02", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-03", measured: true, dominantBrand: "Brawn", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-04", measured: true, dominantBrand: "Grainly", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-05", measured: true, dominantBrand: "Grainly", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
    { day: "2026-11-06", measured: true, dominantBrand: "Grainly", totalSponsoredSlots: 2, dominantBrandSlots: 2 },
  ];
  const onsets = detectSponsoredDominanceOnsets(observations, 3, 0.8);
  assert.deepEqual(onsets, [
    { day: "2026-11-03", brand: "Brawn" },
    { day: "2026-11-06", brand: "Grainly" },
  ]);
});

// attributeGroundLostCause
test("a drop coinciding with a sustained-dominance cell -> competitor_push", () => {
  const cause = attributeGroundLostCause({ cellKey: "a" }, new Set(["a"]), new Set());
  assert.equal(cause, "competitor_push");
});

test("a drop coinciding with a sustained-stockout cell (no dominance) -> stockout", () => {
  const cause = attributeGroundLostCause({ cellKey: "a" }, new Set(), new Set(["a"]));
  assert.equal(cause, "stockout");
});

test("both dominance and stockout present -> competitor_push takes priority", () => {
  const cause = attributeGroundLostCause({ cellKey: "a" }, new Set(["a"]), new Set(["a"]));
  assert.equal(cause, "competitor_push");
});

test("neither present -> unknown", () => {
  const cause = attributeGroundLostCause({ cellKey: "a" }, new Set(), new Set());
  assert.equal(cause, "unknown");
});

// computeHeadline
test("measuredWeightFraction below threshold -> not-enough-measured headline, ignoring other signals", () => {
  const headline = computeHeadline({
    organicTrendDelta: -0.5,
    sponsoredTrendDelta: null,
    measuredWeightFraction: 0.2,
    topGroundLost: [],
    sustainedStockouts: [{ cellKey: "x" }],
    sustainedSponsoredDominance: [{ cellKey: "y", brand: "Brawn" }],
  });
  assert.match(headline, /not enough/i);
});

test("a sustained sponsored-dominance entry present -> names that brand as the cause", () => {
  const headline = computeHeadline({
    organicTrendDelta: -0.1,
    sponsoredTrendDelta: null,
    measuredWeightFraction: 0.9,
    topGroundLost: [],
    sustainedStockouts: [],
    sustainedSponsoredDominance: [{ cellKey: "y", brand: "Brawn" }],
  });
  assert.match(headline, /Brawn/);
});

test("a sustained stockout present (no dominance) -> names the stockout", () => {
  const headline = computeHeadline({
    organicTrendDelta: -0.1,
    sponsoredTrendDelta: null,
    measuredWeightFraction: 0.9,
    topGroundLost: [],
    sustainedStockouts: [{ cellKey: "S04|P001" }],
    sustainedSponsoredDominance: [],
  });
  assert.match(headline, /stock/i);
});

test("neither present, trend delta clearly positive -> an improved message", () => {
  const headline = computeHeadline({
    organicTrendDelta: 0.1,
    sponsoredTrendDelta: null,
    measuredWeightFraction: 0.9,
    topGroundLost: [],
    sustainedStockouts: [],
    sustainedSponsoredDominance: [],
  });
  assert.match(headline, /improved|up|increased/i);
});

test("neither present, trend delta clearly negative, names the top ground-lost cell", () => {
  const headline = computeHeadline({
    organicTrendDelta: -0.1,
    sponsoredTrendDelta: null,
    measuredWeightFraction: 0.9,
    topGroundLost: [{ cellKey: "S01|protein bar", weight: 1, organicShareDelta: -0.1, sponsoredShareDelta: null, weightedImpact: 0.1 }],
    sustainedStockouts: [],
    sustainedSponsoredDominance: [],
  });
  assert.match(headline, /S01\|protein bar/);
});

test("everything flat, no clear signal -> a neutral stable message", () => {
  const headline = computeHeadline({
    organicTrendDelta: 0,
    sponsoredTrendDelta: 0,
    measuredWeightFraction: 0.9,
    topGroundLost: [],
    sustainedStockouts: [],
    sustainedSponsoredDominance: [],
  });
  assert.match(headline, /steady|stable|flat/i);
});
