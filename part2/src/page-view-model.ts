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
import { getVisibilityTrend, getOwnedVsRentedSplit, getGroundLostCandidates, type VisibilityTrendPoint, type OwnedVsRentedSplit } from "./metrics-stub.ts";

const TRACKED_BRAND = "Peakfuel";

// The one real composition-shift scenario this mock has (architecture.md, knowledgebase.md).
// Not a general city-lookup mechanism -- a real production page would read /v1/stores for this.
const COMPETITOR_WATCH_KEYWORD = "protein bar";
const COMPETITOR_WATCH_CITY_STORES = ["S01", "S02", "S03", "S04", "S05", "S06", "S07"];
const COMPETITOR_BRAND = "Brawn";

export type TierBReader = TierBHistoryReader & {
  getAllPageOutcomes(): { storeId: string; keyword: string; day: string; page: number; outcome: "promoted" | "rejected" }[];
  getPromotedPageHistory(storeId: string, keyword: string, page: number): { day: string; items: TierBItem[] }[];
};

export interface PageViewModel {
  displayDay: string;
  headline: Headline;
  visibilityTrend: VisibilityTrendPoint[];
  ownedVsRented: OwnedVsRentedSplit;
  groundLost: CellDelta[];
  stockAlerts: StockAlert[];
  attribution: DropAttributionResult;
}

function distinctPromotedCells(outcomes: { storeId: string; keyword: string; outcome: string }[]): { storeId: string; keyword: string }[] {
  const seen = new Set<string>();
  const cells: { storeId: string; keyword: string }[] = [];
  for (const o of outcomes) {
    if (o.outcome !== "promoted") continue;
    const key = `${o.storeId}|${o.keyword}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cells.push({ storeId: o.storeId, keyword: o.keyword });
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

function collectStockAlerts(tierBStore: TierBReader, cells: { storeId: string; keyword: string }[], displayDay: string): StockAlert[] {
  const alerts: StockAlert[] = [];
  const seenProductStore = new Set<string>();
  for (const cell of cells) {
    // page 1 is always attempted for every (store, keyword, day) (architecture.md) --
    // its promoted-day set is a reliable index of "this cell had real activity that day,"
    // even though the stock-check itself merges content from all pages.
    const page1Days = Array.from(new Set(tierBStore.getPromotedPageHistory(cell.storeId, cell.keyword, 1).map((e) => e.day))).sort();
    const priorDay = page1Days.filter((d) => d < displayDay).reverse()[0];

    const latestItems = mergeItemsAcrossPages(cell, tierBStore, displayDay);
    if (latestItems.length === 0) continue;
    const previousItems = priorDay ? mergeItemsAcrossPages(cell, tierBStore, priorDay) : [];

    const latest: DayKeyedItems = { day: displayDay, storeId: cell.storeId, items: latestItems };
    const previous: DayKeyedItems | null = priorDay ? { day: priorDay, storeId: cell.storeId, items: previousItems } : null;

    for (const alert of findPersistentStockouts(latest, previous, TRACKED_BRAND)) {
      const dedupeKey = `${alert.storeId}|${alert.productId}`;
      if (seenProductStore.has(dedupeKey)) continue;
      seenProductStore.add(dedupeKey);
      alerts.push(alert);
    }
  }
  return alerts;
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

  return findCompetitorOnset(dailyShares, COMPETITOR_BRAND);
}

export function buildPageViewModel(tierBStore: TierBReader): PageViewModel {
  const outcomes = tierBStore.getAllPageOutcomes();
  const displayDay = mostRecentPromotedDay(outcomes);
  if (displayDay === null) {
    throw new Error("No promoted Tier B data exists yet -- run the crawler and promotion pipeline first.");
  }

  const cells = distinctPromotedCells(outcomes);
  const stockAlerts = collectStockAlerts(tierBStore, cells, displayDay);
  const competitorOnset = collectCompetitorOnset(tierBStore);

  const groundLostCandidates = getGroundLostCandidates(TRACKED_BRAND, displayDay);
  const measuredDeltas: CellDelta[] = groundLostCandidates
    .filter((c) => c.deltaSharePct.value !== null)
    .map((c) => ({ storeId: c.storeId, keyword: c.keyword, city: c.city, deltaSharePct: c.deltaSharePct.value as number, weightedImpact: c.weightedImpact.value as number }));
  const groundLost = rankGroundLost(measuredDeltas, 5);

  const visibilityTrend = getVisibilityTrend(TRACKED_BRAND, displayDay);
  const ownedVsRented = getOwnedVsRentedSplit(TRACKED_BRAND, displayDay);

  const latestTrendPoint = visibilityTrend[visibilityTrend.length - 1];
  const priorTrendPoint = visibilityTrend[visibilityTrend.length - 2];
  const trendMeasured = latestTrendPoint?.overall.value !== null && priorTrendPoint?.overall.value !== null;

  const attribution = attributeDropCause({
    measured: trendMeasured,
    ownStockout: stockAlerts.length > 0,
    competitorOnsetOngoing: competitorOnset?.currentlyOngoing ?? false,
    competitorBrand: COMPETITOR_BRAND,
    rentedShareDroppedWhileOwnedSteady: false,
  });

  const direction =
    !trendMeasured
      ? "insufficient_data"
      : latestTrendPoint.overall.value! < priorTrendPoint.overall.value!
        ? "down"
        : latestTrendPoint.overall.value! > priorTrendPoint.overall.value!
          ? "up"
          : "flat";

  const headline = pickHeadline({ direction }, attribution.cause);

  return { displayDay, headline, visibilityTrend, ownedVsRented, groundLost, stockAlerts, attribution };
}
