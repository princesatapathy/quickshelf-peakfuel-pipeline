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
  detectStockTransitions,
  detectSustainedSponsoredDominance,
  detectSponsoredDominanceOnsets,
  attributeGroundLostCause,
  computeHeadline,
  type WeightedVisibilityPoint,
  type VisibilityTrendPoint,
  type StockObservation,
  type SponsoredDominanceObservation,
} from "./visibility-metrics.ts";

const STOCKOUT_MIN_CONSECUTIVE_DAYS = 3;
const DOMINANCE_MIN_CONSECUTIVE_DAYS = 3;
const DOMINANCE_MIN_SHARE_OF_SLOTS = 0.8;

export type ValueDisplay = { value: number | null; display: string; label: string; sourceDay: string | null };

export function formatShare(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

export function formatShareDelta(value: number | null): string {
  return value === null ? "—" : `${value >= 0 ? "+" : ""}${Math.round(value * 100)}%`;
}

function toValueDisplay(value: number | null, day: string): ValueDisplay {
  return { value, display: formatShare(value), label: value === null ? "not yet measured" : "Live", sourceDay: value === null ? null : day };
}

export type ResolvedStore = { canonicalStore: string; requestedAs: string };

export function openReportData(dbPath: string) {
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

  // Bulk-loaded once, replacing per-cell DB round-trips in every loop below.
  const page1ByKey = new Map<string, TierBItem[]>();
  const anyPageByKey = new Map<string, TierBItem[]>();
  for (const p of tierBStore.getAllPromotedPages()) {
    const dayKey = `${p.storeId}|${p.keyword}|${p.day}`;
    if (p.page === 1) page1ByKey.set(dayKey, p.items);
    anyPageByKey.set(dayKey, [...(anyPageByKey.get(dayKey) ?? []), ...p.items]);
  }

  function resolveStore(requestedId: string): ResolvedStore {
    return { canonicalStore: canonicalByStoreId.get(requestedId) ?? requestedId, requestedAs: requestedId };
  }

  function getPage1Items(storeId: string, keyword: string, day: string): TierBItem[] | null {
    return page1ByKey.get(`${storeId}|${keyword}|${day}`) ?? null;
  }

  // Stock status scans every page, not just page 1 -- rank bounces across pages day to day.
  function getAnyPageItems(storeId: string, keyword: string, day: string): TierBItem[] {
    return anyPageByKey.get(`${storeId}|${keyword}|${day}`) ?? [];
  }

  function getCellVisibility(storeId: string, keyword: string, day: string, trackedBrand: string) {
    const { canonicalStore } = resolveStore(storeId);
    const items = getPage1Items(canonicalStore, keyword, day);
    const visibility = items ? computeCellVisibility(items, trackedBrand) : null;
    return {
      ownedVisibility: toValueDisplay(visibility?.ownedVisibility ?? null, day),
      rentedVisibility: toValueDisplay(visibility?.rentedVisibility ?? null, day),
    };
  }

  function pointsForDay(day: string, trackedBrand: string, keywordFilter?: string): WeightedVisibilityPoint[] {
    const points: WeightedVisibilityPoint[] = [];
    for (const storeId of physicalStoreIds) {
      for (const keyword of keywordFilter ? [keywordFilter] : keywords) {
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

  function getRollup(day: string, trackedBrand: string, city?: string, keyword?: string) {
    const points = pointsForDay(day, trackedBrand, keyword).filter((p) => !city || cityByStoreId.get(p.cellKey.split("|")[0]) === city);
    return computeWeightedVisibilityRollup(points);
  }

  // Discovers which of the tracked brand's products a store actually carries, and which
  // keywords surfaced each one -- so a tool doesn't need to already know a product id.
  function getTrackedBrandProducts(storeId: string, trackedBrand: string, days: string[], keywordFilter?: string): { productId: string; keywords: string[] }[] {
    const { canonicalStore } = resolveStore(storeId);
    const keywordsByProduct = new Map<string, Set<string>>();
    for (const keyword of keywordFilter ? [keywordFilter] : keywords) {
      for (const day of days) {
        for (const item of getAnyPageItems(canonicalStore, keyword, day)) {
          if (item.brand !== trackedBrand) continue;
          const set = keywordsByProduct.get(item.productId) ?? new Set<string>();
          set.add(keyword);
          keywordsByProduct.set(item.productId, set);
        }
      }
    }
    return [...keywordsByProduct.entries()].map(([productId, kws]) => ({ productId, keywords: [...kws].sort() }));
  }

  function getStockObservations(storeId: string, productId: string, trackedKeywords: string[], days: string[]): StockObservation[] {
    const { canonicalStore } = resolveStore(storeId);
    return days.map((day) => {
      const sightings: boolean[] = [];
      for (const keyword of trackedKeywords) {
        const item = getAnyPageItems(canonicalStore, keyword, day).find((i) => i.productId === productId);
        if (item) sightings.push(item.inStock);
      }
      return { day, inStock: resolveDailyStockStatus(sightings) };
    });
  }

  // trackedBrand is excluded from the "who's dominant" brandCounts map --
  // without this, the tracked brand itself holding most of its own sponsored
  // slots gets reported as a competitor push against itself (a real Codex
  // finding). It still counts toward `total` (the denominator), since a
  // competitor's share-of-slots is still meaningful even when the tracked
  // brand holds some of the rest.
  function getDominanceObservations(city: string, keyword: string, days: string[], trackedBrand: string): SponsoredDominanceObservation[] {
    const cityStoreIds = physicalStoreIds.filter((id) => cityByStoreId.get(id) === city);
    return days.map((day) => {
      const brandCounts = new Map<string, number>();
      let total = 0;
      let measured = false;
      for (const storeId of cityStoreIds) {
        const items = getPage1Items(storeId, keyword, day);
        if (items !== null) measured = true;
        for (const item of items ?? []) {
          if (!item.sponsored) continue;
          total += 1;
          if (item.brand === trackedBrand) continue;
          brandCounts.set(item.brand, (brandCounts.get(item.brand) ?? 0) + 1);
        }
      }
      const dominant = [...brandCounts.entries()].sort((a, b) => b[1] - a[1])[0];
      return { day, measured, dominantBrand: dominant ? dominant[0] : null, totalSponsoredSlots: total, dominantBrandSlots: dominant ? dominant[1] : 0 };
    });
  }

  function getStockEvents(storeId: string, productId: string, trackedKeywords: string[], days: string[]) {
    return detectStockTransitions(getStockObservations(storeId, productId, trackedKeywords, days));
  }

  function getDominanceOnsets(city: string, keyword: string, days: string[], trackedBrand: string) {
    return detectSponsoredDominanceOnsets(
      getDominanceObservations(city, keyword, days, trackedBrand),
      DOMINANCE_MIN_CONSECUTIVE_DAYS,
      DOMINANCE_MIN_SHARE_OF_SLOTS,
    );
  }

  function buildDailyVisibilityReport(trackedBrand: string, days: string[]) {
    const dailyRollups: VisibilityTrendPoint[] = days.map((day) => {
      const rollup = computeWeightedVisibilityRollup(pointsForDay(day, trackedBrand));
      return { day, organicShare: rollup.ownedVisibility, sponsoredShare: rollup.rentedVisibility, measuredWeightFraction: rollup.measuredWeightFraction };
    });
    const trend = computeVisibilityTrendSeries(dailyRollups);

    const latestDay = days[days.length - 1];
    const recentDays = days.slice(-3);
    const priorDays = days.slice(0, -3).slice(-7);
    function averagedPoints(sampleDays: string[]): WeightedVisibilityPoint[] {
      const byCellKey = new Map<string, { weight: number; organicShares: number[]; sponsoredShares: number[] }>();
      for (const day of sampleDays) {
        for (const point of pointsForDay(day, trackedBrand)) {
          const entry = byCellKey.get(point.cellKey) ?? { weight: point.weight, organicShares: [], sponsoredShares: [] };
          if (point.organicShare !== null) entry.organicShares.push(point.organicShare);
          if (point.sponsoredShare !== null) entry.sponsoredShares.push(point.sponsoredShare);
          byCellKey.set(point.cellKey, entry);
        }
      }
      return [...byCellKey.entries()].map(([cellKey, e]) => ({
        cellKey,
        weight: e.weight,
        organicShare: e.organicShares.length > 0 ? e.organicShares.reduce((a, b) => a + b, 0) / e.organicShares.length : null,
        sponsoredShare: e.sponsoredShares.length > 0 ? e.sponsoredShares.reduce((a, b) => a + b, 0) / e.sponsoredShares.length : null,
      }));
    }
    const groundLostRaw = computeGroundLost(averagedPoints(recentDays), priorDays.length > 0 ? averagedPoints(priorDays) : averagedPoints([days[0]]));

    // Stock: tracked brand's own products only, across every page (rank noise), per (store, product).
    const productKeywordsByCell = new Map<string, Set<string>>();
    for (const storeId of physicalStoreIds) {
      for (const keyword of keywords) {
        for (const day of days) {
          getAnyPageItems(storeId, keyword, day)
            .filter((item) => item.brand === trackedBrand)
            .forEach((item) => {
              const key = `${storeId}|${item.productId}`;
              const set = productKeywordsByCell.get(key) ?? new Set<string>();
              set.add(keyword);
              productKeywordsByCell.set(key, set);
            });
        }
      }
    }

    const stockoutAlerts: { storeId: string; productId: string; consecutiveOosDays: number; keywords: string[] }[] = [];
    const stockoutCellKeys = new Set<string>(); // keyed storeId|keyword -- only where the OOS product actually appears
    for (const [cellKey, keywordSet] of productKeywordsByCell) {
      const [storeId, productId] = cellKey.split("|");
      const trackedKeywords = [...keywordSet];
      const result = detectSustainedStockout(getStockObservations(storeId, productId, trackedKeywords, days), STOCKOUT_MIN_CONSECUTIVE_DAYS);
      if (result.currentlyFlagged) {
        stockoutAlerts.push({ storeId, productId, consecutiveOosDays: result.consecutiveOosDays, keywords: trackedKeywords });
        trackedKeywords.forEach((kw) => stockoutCellKeys.add(`${storeId}|${kw}`));
      }
    }

    const cities = [...new Set(stores.map((s) => s.city))];
    const dominanceAlerts: { city: string; keyword: string; brand: string; consecutiveDominantDays: number }[] = [];
    const dominantCityKeywordKeys = new Set<string>();
    for (const city of cities) {
      for (const keyword of keywords) {
        const result = detectSustainedSponsoredDominance(
          getDominanceObservations(city, keyword, days, trackedBrand),
          DOMINANCE_MIN_CONSECUTIVE_DAYS,
          DOMINANCE_MIN_SHARE_OF_SLOTS,
        );
        if (result.currentlyFlagged && result.dominantBrand) {
          dominanceAlerts.push({ city, keyword, brand: result.dominantBrand, consecutiveDominantDays: result.consecutiveDominantDays });
          dominantCityKeywordKeys.add(`${city}|${keyword}`);
        }
      }
    }

    function withCause(entries: typeof groundLostRaw) {
      return entries.map((entry) => {
        const [storeId, ...rest] = entry.cellKey.split("|");
        const keyword = rest.join("|");
        const cityKey = `${cityByStoreId.get(storeId)}|${keyword}`;
        const cause = attributeGroundLostCause(
          entry,
          dominantCityKeywordKeys.has(cityKey) ? new Set([entry.cellKey]) : new Set(),
          stockoutCellKeys.has(entry.cellKey) ? new Set([entry.cellKey]) : new Set(),
        );
        return { cellKey: entry.cellKey, weight: entry.weight, dropMagnitude: entry.weightedImpact, cause };
      });
    }

    const ownedDrops = withCause(
      groundLostRaw.filter((e) => e.organicShareDelta !== null && e.organicShareDelta < 0).sort((a, b) => (b.weightedImpact ?? 0) - (a.weightedImpact ?? 0)),
    );
    const rentedDrops = withCause(
      groundLostRaw
        .filter((e) => e.sponsoredShareDelta !== null && e.sponsoredShareDelta < 0)
        .map((e) => ({ ...e, weightedImpact: e.sponsoredShareDelta !== null ? Math.abs(e.sponsoredShareDelta) * e.weight : null }))
        .sort((a, b) => (b.weightedImpact ?? 0) - (a.weightedImpact ?? 0)),
    );

    // The headline's own trend delta (above) compares latestDay against the
    // nearest PRIOR MEASURED day, one pair of days -- but topGroundLost was
    // being fed from groundLostRaw, which compares a 3-day vs 7-day smoothed
    // window instead. Same headline, two different baselines for "what
    // changed" -- a real Codex finding. ownedDrops/rentedDrops (the
    // dashboard panels, not the headline) are an intentional separate design
    // and keep using the smoothed groundLostRaw; only the headline's own
    // ground-lost input is re-derived here to match its own trend delta's
    // single-day-pair baseline.
    let priorMeasuredDay: string | null = null;
    for (let i = dailyRollups.length - 2; i >= 0; i--) {
      if (dailyRollups[i].organicShare !== null && dailyRollups[i].sponsoredShare !== null) {
        priorMeasuredDay = dailyRollups[i].day;
        break;
      }
    }
    const headlineGroundLost =
      priorMeasuredDay !== null ? computeGroundLost(pointsForDay(latestDay, trackedBrand), pointsForDay(priorMeasuredDay, trackedBrand)) : [];

    const headline = computeHeadline({
      organicTrendDelta: trend[trend.length - 1]?.organicDeltaFromPriorMeasuredDay ?? null,
      sponsoredTrendDelta: trend[trend.length - 1]?.sponsoredDeltaFromPriorMeasuredDay ?? null,
      measuredWeightFraction: dailyRollups[dailyRollups.length - 1]?.measuredWeightFraction ?? 0,
      topGroundLost: headlineGroundLost.filter((e) => e.organicShareDelta !== null && e.organicShareDelta < 0),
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

    return { asOfDay: latestDay, headline, trend, ownedDrops, rentedDrops, stockoutAlerts, dominanceAlerts, worstCoverage };
  }

  return {
    resolveStore,
    getCellVisibility,
    getRollup,
    getTrackedBrandProducts,
    getStockObservations,
    getDominanceObservations,
    getStockEvents,
    getDominanceOnsets,
    buildDailyVisibilityReport,
    close(): void {
      referenceStore.close();
      tierBStore.close();
      coverageTable.close();
    },
  };
}
