// Wiring only -- not unit-tested, same precedent as crawler-main.ts/promote-capture.ts.
//
// Scope note (orchestrator decision, this worktree's Chatlog.md): headline/attribution/
// ground-lost/stockout/competitor-onset logic is owned by the parallel session's shared
// metric module (visibility-metrics.ts, not yet built). This worktree's own prior versions
// of that logic (stock-alerts.ts, competitor-onset.ts, ground-lost.ts, drop-attribution.ts,
// headline.ts) were deleted to avoid computing the same thing in two places. Everything below
// marked STUB is metrics-stub.ts placeholder data standing in for that module's real output --
// swap plan: once visibility-metrics.ts + its real data-wiring land, replace the stub calls
// below with calls into it; render-page.ts's shape expectations should not need to change.
import {
  getVisibilityTrend,
  getOwnedVsRentedSplit,
  getGroundLostCandidates,
  type VisibilityTrendPoint,
  type OwnedVsRentedSplit,
  type StubMetricValue,
} from "./metrics-stub.ts";

const TRACKED_BRAND = "Peakfuel";

const STORE_ALIASES: Record<string, string> = { S07: "S03" };
function canonicalStoreId(storeId: string): string {
  return STORE_ALIASES[storeId] ?? storeId;
}

export type TierBReader = {
  getAllPageOutcomes(): { storeId: string; keyword: string; day: string; page: number; outcome: "promoted" | "rejected" }[];
};

export interface CoverageSummary {
  measuredCells: number;
  totalCells: number;
}

export interface GroundLostRow {
  storeId: string;
  keyword: string;
  city: string;
  deltaSharePct: StubMetricValue;
}

export interface PageViewModel {
  displayDay: string;
  visibilityTrend: VisibilityTrendPoint[];
  ownedVsRented: OwnedVsRentedSplit;
  groundLost: GroundLostRow[];
  coverage: CoverageSummary;
}

function distinctCanonicalCells(outcomes: { storeId: string; keyword: string; outcome: string }[]): Set<string> {
  const cells = new Set<string>();
  for (const o of outcomes) {
    if (o.outcome !== "promoted") continue;
    cells.add(`${canonicalStoreId(o.storeId)}|${o.keyword}`);
  }
  return cells;
}

function mostRecentPromotedDay(outcomes: { day: string; outcome: string }[]): string | null {
  const promotedDays = outcomes.filter((o) => o.outcome === "promoted").map((o) => o.day);
  return promotedDays.length === 0 ? null : promotedDays.reduce((max, day) => (day > max ? day : max));
}

export function buildPageViewModel(tierBStore: TierBReader): PageViewModel {
  const outcomes = tierBStore.getAllPageOutcomes();
  const displayDay = mostRecentPromotedDay(outcomes);
  if (displayDay === null) {
    throw new Error("No promoted Tier B data exists yet -- run the crawler and promotion pipeline first.");
  }

  const totalCells = distinctCanonicalCells(outcomes).size;
  const measuredCells = new Set(
    outcomes.filter((o) => o.day === displayDay && o.outcome === "promoted" && o.page === 1).map((o) => `${canonicalStoreId(o.storeId)}|${o.keyword}`),
  ).size;

  // STUB below this line -- pending the parallel session's visibility-metrics.ts.
  const visibilityTrend = getVisibilityTrend(TRACKED_BRAND, displayDay);
  const ownedVsRented = getOwnedVsRentedSplit(TRACKED_BRAND, displayDay);
  const groundLost: GroundLostRow[] = getGroundLostCandidates(TRACKED_BRAND, displayDay).map((c) => ({
    storeId: c.storeId,
    keyword: c.keyword,
    city: c.city,
    deltaSharePct: c.deltaSharePct,
  }));

  return { displayDay, visibilityTrend, ownedVsRented, groundLost, coverage: { measuredCells, totalCells } };
}
