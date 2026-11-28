// STUB — placeholder for the shared metric module being built in parallel on this branch
// (visibility trend, volume-weighted rollup, owned-vs-rented split: architecture.md piece 4,
// decision.md §23 point 3). Numbers below are fake-but-plausible fixtures, not computed from
// real data. Every value is shaped { value, confidence } -- the same discipline PageDisplay
// already enforces for real data -- so the renderer's null-handling is exercised now and
// stays correct once this file's exports are swapped for the real module's.
//
// Swap plan: when the real module lands, replace this file's exports (same function/shape
// signatures) with calls into it. Nothing outside this file should need to change.
//
// render-page.ts checks this flag and visibly marks every stub-sourced number so it can
// never be mistaken for a real "Live" measurement -- a fabricated number rendered identically
// to real data would itself violate BACKGROUND.md:28's "never show it as zero" spirit, just
// inverted (showing a guess as if it were measured).
export const METRICS_ARE_STUB = true;

export interface StubMetricValue {
  value: number | null;
  confidence: number;
}

// Field names (organicShare/sponsoredShare) deliberately match the real shared metric
// module's proposed VisibilityTrendPoint shape (main checkout Chatlog.md, "Piece 4 — the
// page" section) rather than an invented one -- keeps owned and rented always separate
// (BACKGROUND.md's explicit rule) and keeps the eventual swap a rename-free drop-in.
export interface VisibilityTrendPoint {
  day: string;
  organicShare: StubMetricValue;
  sponsoredShare: StubMetricValue;
}

export interface OwnedVsRentedSplit {
  owned: StubMetricValue;
  rented: StubMetricValue;
}

// A fake but directionally-plausible trend: organic roughly flat, sponsored dipping --
// illustrates headline.ts's "down" path for rented specifically, without claiming this is
// measured data (every value here is STUB-marked at render time, see METRICS_ARE_STUB).
export function getVisibilityTrend(_brand: string, _upToDay: string): VisibilityTrendPoint[] {
  const days = ["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14"];
  const organic = [23, 24, 23, 22, 22, 23, 22];
  const sponsored = [12, 11, 11, 10, 9, 8, 7];
  return days.map((day, i) => ({
    day,
    organicShare: { value: organic[i], confidence: 100 },
    sponsoredShare: { value: sponsored[i], confidence: 100 },
  }));
}

export function getOwnedVsRentedSplit(_brand: string, _day: string): OwnedVsRentedSplit {
  return { owned: { value: 22, confidence: 100 }, rented: { value: 7, confidence: 100 } };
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
