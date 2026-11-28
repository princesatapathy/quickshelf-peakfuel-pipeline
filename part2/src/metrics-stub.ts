// STUB — placeholder for the shared metric module being built in parallel on this branch
// (visibility trend, volume-weighted rollup, owned-vs-rented split: architecture.md piece 4,
// decision.md §23 point 3). Numbers below are fake-but-plausible fixtures, not computed from
// real data. Every value is shaped { value, confidence } -- the same discipline PageDisplay
// already enforces for real data -- so the renderer's null-handling is exercised now and
// stays correct once this file's exports are swapped for the real module's.
//
// Swap plan: when the real module lands, replace this file's exports (same function/shape
// signatures) with calls into it. Nothing outside this file should need to change.

export interface StubMetricValue {
  value: number | null;
  confidence: number;
}

export interface VisibilityTrendPoint {
  day: string;
  overall: StubMetricValue;
}

export interface OwnedVsRentedSplit {
  owned: StubMetricValue;
  rented: StubMetricValue;
}

// A fake but directionally-flat-then-dipping trend across the real 14-day window, ending on
// a dip -- illustrates headline.ts's "down" path without claiming this is measured data.
export function getVisibilityTrend(_brand: string, _upToDay: string): VisibilityTrendPoint[] {
  const days = ["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14"];
  const values = [41, 42, 40, 36, 33, 31, 30];
  return days.map((day, i) => ({ day, overall: { value: values[i], confidence: 100 } }));
}

export function getOwnedVsRentedSplit(_brand: string, _day: string): OwnedVsRentedSplit {
  return { owned: { value: 22, confidence: 100 }, rented: { value: 8, confidence: 100 } };
}

export interface StubCellDelta {
  storeId: string;
  keyword: string;
  city: string;
  deltaSharePct: StubMetricValue;
  weightedImpact: StubMetricValue;
}

// Seeds the two cases BACKGROUND.md/decision.md §24 require the renderer to tell apart:
// a legitimate measured zero (matcha powder x Pune, total:0 per knowledgebase.md) and a
// genuinely not-yet-measured cell (confidence 0, value null) -- never collapsed into the
// same "zero" rendering. The rest are ordinary fake losses/gains for layout purposes.
export function getGroundLostCandidates(_brand: string, _day: string): StubCellDelta[] {
  return [
    { storeId: "S04", keyword: "protein bar", city: "Bengaluru", deltaSharePct: { value: -12, confidence: 100 }, weightedImpact: { value: -9, confidence: 100 } },
    { storeId: "S02", keyword: "energy bar", city: "Bengaluru", deltaSharePct: { value: -4, confidence: 100 }, weightedImpact: { value: -2, confidence: 100 } },
    { storeId: "S09", keyword: "protein cookies", city: "Pune", deltaSharePct: { value: 3, confidence: 100 }, weightedImpact: { value: 1, confidence: 100 } },
    { storeId: "S08", keyword: "matcha powder", city: "Pune", deltaSharePct: { value: 0, confidence: 100 }, weightedImpact: { value: 0, confidence: 100 } },
    { storeId: "S10", keyword: "trail mix", city: "Pune", deltaSharePct: { value: null, confidence: 0 }, weightedImpact: { value: null, confidence: 0 } },
  ];
}
