// Wiring only -- not unit-tested, same precedent as crawler-main.ts/promote-capture.ts:
// this just composes already-tested pieces (the 6 pure functions + the real Tier B reads),
// proven by actually opening the page in a browser, not by more unit tests.
import type { TierBHistoryReader } from "./page-display-reader.ts";
import { getPageDisplay } from "./page-display-reader.ts";
import type { TierBItem } from "./tier-b-store.ts";
import { findPersistentStockouts, type DayKeyedItems, type StockAlert } from "./stock-alerts.ts";
import { computeSponsoredBrandShare, findCompetitorOnset } from "./competitor-onset.ts";
import { rankGroundLost, type CellDelta } from "./ground-lost.ts";
import { attributeDropCause, type DropAttributionResult } from "./drop-attribution.ts";
import { pickHeadline, type Headline } from "./headline.ts";
import { getVisibilityTrend, getOwnedVsRentedSplit, getGroundLostCandidates, type VisibilityTrendPoint, type OwnedVsRentedSplit, type StubMetricValue } from "./metrics-stub.ts";

const TRACKED_BRAND = "Peakfuel";

// The one real composition-shift scenario this mock has (architecture.md, knowledgebase.md).
// Not a general city-lookup mechanism -- a real production page would read /v1/stores for this.
const COMPETITOR_WATCH_KEYWORD = "protein bar";
const COMPETITOR_WATCH_CITY_STORES = ["S01", "S02", "S03", "S04", "S05", "S06", "S07"];
const COMPETITOR_BRAND = "Brawn";

// Same physical store, two IDs (knowledgebase.md) -- canonicalized wherever cells are counted
// or deduplicated, so S07 and S03 never count as two separate tracked cells.
const STORE_ALIASES: Record<string, string> = { S07: "S03" };
function canonicalStoreId(storeId: string): string {
  return STORE_ALIASES[storeId] ?? storeId;
}

export type TierBReader = TierBHistoryReader & {
  getAllPageOutcomes(): { storeId: string; keyword: string; day: string; page: number; outcome: "promoted" | "rejected" }[];
  getPromotedPageHistory(storeId: string, keyword: string, page: number): { day: string; items: TierBItem[] }[];
};

export type GroundLostRow = CellDelta & { attribution: DropAttributionResult };

export interface CoverageSummary {
  measuredCells: number;
  totalCells: number;
}

export interface PageViewModel {
  displayDay: string;
  organicHeadline: Headline;
  sponsoredHeadline: Headline;
  visibilityTrend: VisibilityTrendPoint[];
  ownedVsRented: OwnedVsRentedSplit;
  groundLost: GroundLostRow[];
  notMeasuredGroundLost: { storeId: string; keyword: string; city: string }[];
  stockAlerts: StockAlert[];
  competitorOnset: { brand: string; keyword: string; city: string; latestSharePct: number | null; onsetDay: string; currentlyOngoing: boolean } | null;
  coverage: CoverageSummary;
}

function distinctPromotedCells(outcomes: { storeId: string; keyword: string; outcome: string }[]): { storeId: string; keyword: string }[] {
  const seen = new Set<string>();
  const cells: { storeId: string; keyword: string }[] = [];
  for (const o of outcomes) {
    if (o.outcome !== "promoted") continue;
    const storeId = canonicalStoreId(o.storeId);
    const key = `${storeId}|${o.keyword}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cells.push({ storeId, keyword: o.keyword });
  }
  return cells;
}

function mostRecentPromotedDay(outcomes: { day: string; outcome: string }[]): string | null {
  const promotedDays = outcomes.filter((o) => o.outcome === "promoted").map((o) => o.day);
  return promotedDays.length === 0 ? null : promotedDays.reduce((max, day) => (day > max ? day : max));
}

const TRACKED_PAGE_NUMBERS = [1, 2, 3];

// Stock status isn't about rank visibility -- a product can move between pages day to day
// (confirmed live: P001 at S04/protein bar sat on page 2 on 11-13, page 1 on 11-14, the same
// day the push also reorders organic rank). Merging all 3 pages per cell/day is what keeps a
// real persistent stockout from being missed just because the item's page changed.
function mergeItemsAcrossPages(cell: { storeId: string; keyword: string }, tierBStore: TierBReader, day: string): TierBItem[] {
  const items: TierBItem[] = [];
  for (const page of TRACKED_PAGE_NUMBERS) {
    const history = tierBStore.getPromotedPageHistory(cell.storeId, cell.keyword, page);
    const entry = history.find((e) => e.day === day);
    if (entry) items.push(...entry.items);
  }
  return items;
}

function collectStockAlerts(
  tierBStore: TierBReader,
  cells: { storeId: string; keyword: string }[],
  displayDay: string,
): { alerts: StockAlert[]; stockoutCellKeys: Set<string> } {
  const alerts: StockAlert[] = [];
  const stockoutCellKeys = new Set<string>();
  const seenProductStore = new Set<string>();
  for (const cell of cells) {
    // Found live: indexing "measured days" off page 1 alone is wrong when content is merged
    // across pages -- a day where page 1 got rejected but page 2/3 still had real data (e.g.
    // S02/"energy bar" on 2026-11-13) would otherwise be skipped as unmeasured, letting the
    // persistence check silently skip over a day that actually contradicts it. The measured-day
    // index must union every page's promoted days for this cell, matching what mergeItemsAcrossPages
    // actually reads.
    const measuredDays = Array.from(
      new Set(TRACKED_PAGE_NUMBERS.flatMap((page) => tierBStore.getPromotedPageHistory(cell.storeId, cell.keyword, page).map((e) => e.day))),
    ).sort();
    // Chain the nearest prior measured days, each within the confidence meter's own 2-day
    // decay window of the one after it (architecture.md: confidence hits 0 at a 3+ day gap) --
    // same staleness semantics as the rest of the page, not a separate threshold invented here.
    // Stops as soon as a gap is too wide, so a stale chain never masquerades as persistence.
    const priorDays: DayKeyedItems[] = [];
    let anchorDay = displayDay;
    for (const candidateDay of [...measuredDays].filter((d) => d < displayDay).reverse()) {
      const gap = Math.round((Date.parse(anchorDay) - Date.parse(candidateDay)) / (1000 * 60 * 60 * 24));
      if (gap > 2) break;
      priorDays.push({ day: candidateDay, storeId: cell.storeId, items: mergeItemsAcrossPages(cell, tierBStore, candidateDay) });
      anchorDay = candidateDay;
      if (priorDays.length >= 2) break;
    }

    const latestItems = mergeItemsAcrossPages(cell, tierBStore, displayDay);
    if (latestItems.length === 0) continue;

    const latest: DayKeyedItems = { day: displayDay, storeId: cell.storeId, items: latestItems };

    const cellAlerts = findPersistentStockouts(latest, priorDays, TRACKED_BRAND);
    if (cellAlerts.length > 0) stockoutCellKeys.add(`${cell.storeId}|${cell.keyword}`);

    for (const alert of cellAlerts) {
      const dedupeKey = `${alert.storeId}|${alert.productId}`;
      if (seenProductStore.has(dedupeKey)) continue;
      seenProductStore.add(dedupeKey);
      alerts.push(alert);
    }
  }
  return { alerts, stockoutCellKeys };
}

function collectCompetitorOnset(tierBStore: TierBReader) {
  const dayShares = new Map<string, { brand: string }[]>();
  for (const storeId of COMPETITOR_WATCH_CITY_STORES) {
    const history = tierBStore.getPromotedPageHistory(storeId, COMPETITOR_WATCH_KEYWORD, 1);
    for (const entry of history) {
      const sponsoredItems = entry.items.filter((item) => item.sponsored);
      const existing = dayShares.get(entry.day) ?? [];
      dayShares.set(entry.day, existing.concat(sponsoredItems));
    }
  }
  const dailyShares = Array.from(dayShares.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, items]) => ({ day, share: computeSponsoredBrandShare(items, COMPETITOR_BRAND) ?? 0 }));

  const onset = findCompetitorOnset(dailyShares, COMPETITOR_BRAND);
  const latestShare = dailyShares[dailyShares.length - 1]?.share ?? null;
  return onset
    ? { brand: COMPETITOR_BRAND, keyword: COMPETITOR_WATCH_KEYWORD, city: "Bengaluru", latestSharePct: latestShare !== null ? Math.round(latestShare * 100) : null, ...onset }
    : null;
}

export function buildPageViewModel(tierBStore: TierBReader): PageViewModel {
  const outcomes = tierBStore.getAllPageOutcomes();
  const displayDay = mostRecentPromotedDay(outcomes);
  if (displayDay === null) {
    throw new Error("No promoted Tier B data exists yet -- run the crawler and promotion pipeline first.");
  }

  const cells = distinctPromotedCells(outcomes);
  const { alerts: stockAlerts, stockoutCellKeys } = collectStockAlerts(tierBStore, cells, displayDay);
  const competitorOnset = collectCompetitorOnset(tierBStore);

  // Per-row attribution, not a single page-wide verdict: each ground-lost row gets its own
  // cause, matched against the real stockout set built above (before dedup) and the real
  // competitor-onset check for that row's own keyword/city. A row whose keyword/city isn't
  // the one watched scenario above falls through to 'unclear' rather than a guess -- the full
  // keyword x city x brand sweep belongs to the real shared metric module's
  // detectSustainedSponsoredDominance, not duplicated here.
  function attributeRow(row: CellDelta): DropAttributionResult {
    const isWatchedCompetitorScenario = row.keyword === COMPETITOR_WATCH_KEYWORD && row.city === "Bengaluru";
    return attributeDropCause({
      measured: true,
      ownStockout: stockoutCellKeys.has(`${row.storeId}|${row.keyword}`),
      competitorOnsetOngoing: isWatchedCompetitorScenario && (competitorOnset?.currentlyOngoing ?? false),
      competitorBrand: competitorOnset?.brand,
      rentedShareDroppedWhileOwnedSteady: false,
    });
  }

  const groundLostCandidates = getGroundLostCandidates(TRACKED_BRAND, displayDay);
  const measuredDeltas: CellDelta[] = groundLostCandidates
    .filter((c) => c.deltaSharePct.value !== null)
    .map((c) => ({ storeId: c.storeId, keyword: c.keyword, city: c.city, deltaSharePct: c.deltaSharePct.value as number, weightedImpact: c.weightedImpact.value as number }));
  const notMeasuredGroundLost = groundLostCandidates
    .filter((c) => c.deltaSharePct.value === null)
    .map((c) => ({ storeId: c.storeId, keyword: c.keyword, city: c.city }));
  const groundLost: GroundLostRow[] = rankGroundLost(measuredDeltas, 5).map((row) => ({ ...row, attribution: attributeRow(row) }));

  const visibilityTrend = getVisibilityTrend(TRACKED_BRAND, displayDay);
  const ownedVsRented = getOwnedVsRentedSplit(TRACKED_BRAND, displayDay);

  function seriesDirection(pick: (point: VisibilityTrendPoint) => StubMetricValue): "up" | "down" | "flat" | "insufficient_data" {
    const latest = pick(visibilityTrend[visibilityTrend.length - 1]);
    const prior = pick(visibilityTrend[visibilityTrend.length - 2]);
    if (latest.value === null || prior.value === null) return "insufficient_data";
    if (latest.value < prior.value) return "down";
    if (latest.value > prior.value) return "up";
    return "flat";
  }

  const topRowCause = groundLost[0]?.attribution.cause ?? null;
  const organicHeadline = pickHeadline({ direction: seriesDirection((p) => p.organicShare) }, topRowCause);
  const sponsoredHeadline = pickHeadline({ direction: seriesDirection((p) => p.sponsoredShare) }, topRowCause);

  // Page 1 only -- visibility (positions 1-8) is defined as page 1 throughout this piece, so
  // "measured" here means the same thing the headline/visibility numbers mean, not "any page
  // landed," which would overcount against what the page actually reports on.
  const coverage: CoverageSummary = {
    measuredCells: new Set(
      outcomes.filter((o) => o.day === displayDay && o.outcome === "promoted" && o.page === 1).map((o) => `${canonicalStoreId(o.storeId)}|${o.keyword}`),
    ).size,
    totalCells: cells.length,
  };

  return {
    displayDay,
    organicHeadline,
    sponsoredHeadline,
    visibilityTrend,
    ownedVsRented,
    groundLost,
    notMeasuredGroundLost,
    stockAlerts,
    competitorOnset,
    coverage,
  };
}
