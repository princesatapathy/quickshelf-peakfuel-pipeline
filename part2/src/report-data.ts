import { openReferenceDataStore } from "./reference-data.ts";
import { openTierBStore, type TierBItem } from "./tier-b-store.ts";
import { openCoverageTable } from "./coverage-table.ts";
import {
  dedupeStoresByLocation,
  computeCellVisibility,
  computeWeightedVisibilityRollup,
  computeGroundLost,
  computeVisibilityTrendSeries,
  resolveDailyStockStatus,
  detectSustainedStockout,
  detectSustainedSponsoredDominance,
  attributeGroundLostCause,
  computeHeadline,
  type WeightedVisibilityPoint,
  type VisibilityTrendPoint,
  type StockObservation,
} from "./visibility-metrics.ts";

const STOCKOUT_MIN_CONSECUTIVE_DAYS = 3;
const DOMINANCE_MIN_CONSECUTIVE_DAYS = 3;
const DOMINANCE_MIN_SHARE_OF_SLOTS = 0.8;

export type DailyVisibilityReport = {
  asOfDay: string;
  headline: string;
  trend: ReturnType<typeof computeVisibilityTrendSeries>;
  groundLost: { cellKey: string; weight: number; organicShareDelta: number | null; weightedImpact: number | null; cause: string }[];
  stockoutAlerts: { storeId: string; productId: string; consecutiveOosDays: number }[];
  dominanceAlerts: { city: string; keyword: string; brand: string; consecutiveDominantDays: number }[];
  worstCoverage: { storeId: string; keyword: string; consecutiveFailures: number }[];
};

export function buildDailyVisibilityReport(dbPath: string, trackedBrand: string, days: string[]): DailyVisibilityReport {
  const referenceStore = openReferenceDataStore(dbPath);
  const tierBStore = openTierBStore(dbPath);
  const coverageTable = openCoverageTable(dbPath);

  const stores = referenceStore.getStores();
  const keywordRefs = referenceStore.getKeywords();
  const keywords = keywordRefs.map((k) => k.keyword);
  const weightByKeyword = new Map(keywordRefs.map((k) => [k.keyword, k.monthlySearches]));

  const canonicalByStoreId = dedupeStoresByLocation(stores);
  const cityByStoreId = new Map(stores.map((s) => [s.storeId, s.city]));
  const physicalStoreIds = [...new Set(canonicalByStoreId.values())];

  // getPromotedPageHistory(storeId, keyword, page) returns EVERY promoted day for that
  // triple in one query -- calling it again per individual day (as the original per-day
  // lookup did) re-fetches and re-deserializes the whole history on every call, redundantly,
  // for both the "which products does this store track" pass and the per-product pass below
  // (which ask about the same (storeId, keyword, day) space). Caching per (storeId, keyword,
  // page) collapses that to one real query per triple for this whole report. Also drops the
  // separate getPageOutcome pre-check: getPromotedPageHistory already only returns rows whose
  // outcome is 'promoted', so "day present in the cached array" and "day was promoted" are the
  // same fact -- checking both was a second query for information the first already carried.
  // Purely a performance fix: output is unchanged, verified against the pre-fix report (same
  // headline/trend/groundLost/alerts on the real captures.db).
  const pageHistoryCache = new Map<string, Map<string, TierBItem[]>>();
  function cachedPageHistory(storeId: string, keyword: string, page: number): Map<string, TierBItem[]> {
    const cacheKey = `${storeId}|${keyword}|${page}`;
    let byDay = pageHistoryCache.get(cacheKey);
    if (!byDay) {
      byDay = new Map(tierBStore.getPromotedPageHistory(storeId, keyword, page).map((h) => [h.day, h.items]));
      pageHistoryCache.set(cacheKey, byDay);
    }
    return byDay;
  }

  function getPage1Items(storeId: string, keyword: string, day: string): TierBItem[] | null {
    return cachedPageHistory(storeId, keyword, 1).get(day) ?? null;
  }

  // Stock status isn't restricted to page 1 the way visibility is -- an item's rank can
  // shift pages between days (confirmed: P001 at S04 moves to page 2 for most of its real
  // OOS stretch), so stock tracking must scan every page, not just the visible one.
  function getAnyPageItems(storeId: string, keyword: string, day: string): TierBItem[] {
    const items: TierBItem[] = [];
    for (let page = 1; page <= 3; page++) {
      const dayItems = cachedPageHistory(storeId, keyword, page).get(day);
      if (dayItems) items.push(...dayItems);
    }
    return items;
  }

  function pointsForDay(day: string): WeightedVisibilityPoint[] {
    const points: WeightedVisibilityPoint[] = [];
    for (const storeId of physicalStoreIds) {
      for (const keyword of keywords) {
        const items = getPage1Items(storeId, keyword, day);
        const visibility = items ? computeCellVisibility(items, trackedBrand) : null;
        points.push({
          cellKey: `${storeId}|${keyword}`,
          weight: weightByKeyword.get(keyword) ?? 0,
          organicShare: visibility?.ownedVisibility ?? null,
          sponsoredShare: visibility?.rentedVisibility ?? null,
        });
      }
    }
    return points;
  }

  const dailyRollups: VisibilityTrendPoint[] = days.map((day) => {
    const rollup = computeWeightedVisibilityRollup(pointsForDay(day));
    return { day, organicShare: rollup.ownedVisibility, sponsoredShare: rollup.rentedVisibility, measuredWeightFraction: rollup.measuredWeightFraction };
  });
  const trend = computeVisibilityTrendSeries(dailyRollups);

  const latestDay = days[days.length - 1];
  const baselineDay = days[0];
  const groundLostRaw = computeGroundLost(pointsForDay(latestDay), pointsForDay(baselineDay));

  // Stock: only the tracked brand's own products, merging multi-keyword same-day sightings via resolveDailyStockStatus.
  const stockoutObservationsByCell = new Map<string, StockObservation[]>();
  for (const storeId of physicalStoreIds) {
    const trackedProductIds = new Set<string>();
    for (const keyword of keywords) {
      for (const day of days) {
        getAnyPageItems(storeId, keyword, day)
          .filter((item) => item.brand === trackedBrand)
          .forEach((item) => trackedProductIds.add(item.productId));
      }
    }
    for (const productId of trackedProductIds) {
      const observations = days.map((day) => {
        const sightings: boolean[] = [];
        for (const keyword of keywords) {
          const item = getAnyPageItems(storeId, keyword, day).find((i) => i.productId === productId);
          if (item) sightings.push(item.inStock);
        }
        return { day, inStock: resolveDailyStockStatus(sightings) };
      });
      stockoutObservationsByCell.set(`${storeId}|${productId}`, observations);
    }
  }

  const stockoutAlerts: DailyVisibilityReport["stockoutAlerts"] = [];
  const stockedOutStoreIds = new Set<string>();
  for (const [cellKey, observations] of stockoutObservationsByCell) {
    const result = detectSustainedStockout(observations, STOCKOUT_MIN_CONSECUTIVE_DAYS);
    if (result.currentlyFlagged) {
      const [storeId, productId] = cellKey.split("|");
      stockoutAlerts.push({ storeId, productId, consecutiveOosDays: result.consecutiveOosDays });
      stockedOutStoreIds.add(storeId);
    }
  }

  // Sponsored dominance: per (city, keyword), across days.
  const cities = [...new Set(stores.map((s) => s.city))];
  const dominanceAlerts: DailyVisibilityReport["dominanceAlerts"] = [];
  const dominantCityKeywordKeys = new Set<string>();
  for (const city of cities) {
    const cityStoreIds = physicalStoreIds.filter((id) => cityByStoreId.get(id) === city);
    for (const keyword of keywords) {
      const observations = days.map((day) => {
        const brandCounts = new Map<string, number>();
        let total = 0;
        for (const storeId of cityStoreIds) {
          for (const item of getPage1Items(storeId, keyword, day) ?? []) {
            if (!item.sponsored) continue;
            total += 1;
            brandCounts.set(item.brand, (brandCounts.get(item.brand) ?? 0) + 1);
          }
        }
        const dominant = [...brandCounts.entries()].sort((a, b) => b[1] - a[1])[0];
        return { day, dominantBrand: dominant ? dominant[0] : null, totalSponsoredSlots: total, dominantBrandSlots: dominant ? dominant[1] : 0 };
      });
      const result = detectSustainedSponsoredDominance(observations, DOMINANCE_MIN_CONSECUTIVE_DAYS, DOMINANCE_MIN_SHARE_OF_SLOTS);
      if (result.currentlyFlagged && result.dominantBrand) {
        dominanceAlerts.push({ city, keyword, brand: result.dominantBrand, consecutiveDominantDays: result.consecutiveDominantDays });
        dominantCityKeywordKeys.add(`${city}|${keyword}`);
      }
    }
  }

  const groundLost = groundLostRaw.map((entry) => {
    const [storeId] = entry.cellKey.split("|");
    const keyword = entry.cellKey.slice(storeId.length + 1);
    const cityKey = `${cityByStoreId.get(storeId)}|${keyword}`;
    const cause = attributeGroundLostCause(
      entry,
      dominantCityKeywordKeys.has(cityKey) ? new Set([entry.cellKey]) : new Set(),
      stockedOutStoreIds.has(storeId) ? new Set([entry.cellKey]) : new Set(),
    );
    return { cellKey: entry.cellKey, weight: entry.weight, organicShareDelta: entry.organicShareDelta, weightedImpact: entry.weightedImpact, cause };
  });

  const headline = computeHeadline({
    organicTrendDelta: trend[trend.length - 1]?.organicDeltaFromPriorMeasuredDay ?? null,
    sponsoredTrendDelta: trend[trend.length - 1]?.sponsoredDeltaFromPriorMeasuredDay ?? null,
    measuredWeightFraction: dailyRollups[dailyRollups.length - 1]?.measuredWeightFraction ?? 0,
    topGroundLost: groundLostRaw,
    sustainedStockouts: stockoutAlerts.map((a) => ({ cellKey: `${a.storeId}|${a.productId}` })),
    sustainedSponsoredDominance: dominanceAlerts.map((a) => ({ cellKey: `${a.city}|${a.keyword}`, brand: a.brand })),
  });

  const allCoverage = keywords.flatMap((keyword) =>
    stores.map((s) => s.storeId).map((storeId) => ({ storeId, keyword, coverage: coverageTable.getCoverage(storeId, keyword) })),
  );
  const worstCoverage = allCoverage
    .filter((c) => c.coverage !== null)
    .map((c) => ({ storeId: c.storeId, keyword: c.keyword, consecutiveFailures: c.coverage!.consecutiveFailures }))
    .sort((a, b) => b.consecutiveFailures - a.consecutiveFailures)
    .slice(0, 5);

  referenceStore.close();
  tierBStore.close();
  coverageTable.close();

  return { asOfDay: latestDay, headline, trend, groundLost, stockoutAlerts, dominanceAlerts, worstCoverage };
}
