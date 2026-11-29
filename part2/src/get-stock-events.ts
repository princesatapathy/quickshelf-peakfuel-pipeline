import { openReportData } from "./report-data.ts";
import { describeDataset } from "./describe-dataset.ts";
import type { CitationRegistry, CitedRow, EntityFields } from "./row-citation-registry.ts";

export type MintedRow = CitedRow & { rowId: string };

type StockTransitionEvent = { day: string; transition: "in_stock_to_out" | "out_to_in_stock" };
type DominanceOnsetEvent = { day: string; brand: string };

function mintStockEventRows(events: StockTransitionEvent[], entityFields: EntityFields, registry: CitationRegistry): MintedRow[] {
  return events.map((event) => {
    const row: CitedRow = {
      label: "Stock transition",
      display: event.transition,
      metricKey: { metric: "stock_transition", day: event.day, ...entityFields },
      value: { kind: "categorical", value: event.transition },
      entityFields,
    };
    return { ...row, rowId: registry.mint(row) };
  });
}

function mintSponsoredPushRows(onsets: DominanceOnsetEvent[], entityFields: EntityFields, registry: CitationRegistry): (MintedRow & { day: string })[] {
  return onsets.map((onset) => {
    const typeRow: CitedRow = {
      label: "Anomaly type",
      display: "sponsored_push",
      metricKey: { metric: "anomaly_type", day: onset.day, ...entityFields },
      value: { kind: "categorical", value: "sponsored_push" },
      entityFields,
    };
    const minted = { ...typeRow, rowId: registry.mint(typeRow), day: onset.day };
    // Brand named as its own citable field -- EntityFields has no brand slot, and the
    // brief requires naming the competitor, not just noting that a drop happened.
    const brandRow: CitedRow = {
      label: "Dominant brand",
      display: onset.brand,
      metricKey: { metric: "dominant_brand", day: onset.day, ...entityFields },
      value: { kind: "categorical", value: onset.brand },
      entityFields,
    };
    registry.mint(brandRow);
    return minted;
  });
}

const STOCKOUT_ANOMALY_MIN_CONSECUTIVE_DAYS = 3;

// A single-day OOS flicker (the mock's unseeded 8% noise) isn't an anomaly worth
// surfacing; only a transition that starts a run sustained for the same threshold
// detectSustainedStockout uses is reported here.
function isSustainedFromTransition(transitionDay: string, observations: { day: string; inStock: boolean | null }[]): boolean {
  const startIndex = observations.findIndex((o) => o.day === transitionDay);
  if (startIndex === -1) return false;
  let consecutive = 0;
  for (let i = startIndex; i < observations.length; i++) {
    const inStock = observations[i].inStock;
    if (inStock === null) continue;
    if (inStock) break;
    consecutive += 1;
    if (consecutive >= STOCKOUT_ANOMALY_MIN_CONSECUTIVE_DAYS) return true;
  }
  return false;
}

function mintStockoutAnomalyRows(
  transitions: StockTransitionEvent[],
  observations: { day: string; inStock: boolean | null }[],
  entityFields: EntityFields,
  registry: CitationRegistry,
): (MintedRow & { day: string })[] {
  return transitions
    .filter((t) => t.transition === "in_stock_to_out" && isSustainedFromTransition(t.day, observations))
    .map((transition) => {
      const row: CitedRow = {
        label: "Anomaly type",
        display: "stockout",
        metricKey: { metric: "anomaly_type", day: transition.day, ...entityFields },
        value: { kind: "categorical", value: "stockout" },
        entityFields,
      };
      return { ...row, rowId: registry.mint(row), day: transition.day };
    });
}

export type GetStockEventsParams = { store?: string; city?: string; keyword?: string; days: string[]; trackedBrand: string };

export function getStockEvents(dbPath: string, params: GetStockEventsParams, registry: CitationRegistry): MintedRow[] {
  const dataset = describeDataset(dbPath);
  const reportData = openReportData(dbPath);

  const storeIds = params.store
    ? [reportData.resolveStore(params.store).canonicalStore]
    : dataset.stores.filter((s) => !params.city || s.city === params.city).map((s) => s.storeId);

  const rows: MintedRow[] = [];
  for (const storeId of storeIds) {
    const products = reportData.getTrackedBrandProducts(storeId, params.trackedBrand, params.days, params.keyword);
    for (const { productId, keywords } of products) {
      const events = reportData.getStockEvents(storeId, productId, keywords, params.days);
      rows.push(...mintStockEventRows(events, { storeId, productId, keyword: keywords[0] }, registry));
    }
  }

  reportData.close();
  return rows;
}

export type GetAnomalyEventsParams = { store?: string; city?: string; keyword?: string; days: string[]; trackedBrand: string };

export function getAnomalyEvents(dbPath: string, params: GetAnomalyEventsParams, registry: CitationRegistry): (MintedRow & { day: string })[] {
  const dataset = describeDataset(dbPath);
  const reportData = openReportData(dbPath);
  const rows: (MintedRow & { day: string })[] = [];

  const cities = params.city ? [params.city] : [...new Set(dataset.stores.map((s) => s.city))];
  for (const city of cities) {
    for (const keyword of params.keyword ? [params.keyword] : dataset.keywords.map((k) => k.keyword)) {
      const onsets = reportData.getDominanceOnsets(city, keyword, params.days, params.trackedBrand);
      rows.push(...mintSponsoredPushRows(onsets, { city, keyword }, registry));
    }
  }

  const storeIds = params.store
    ? [reportData.resolveStore(params.store).canonicalStore]
    : dataset.stores.filter((s) => !params.city || s.city === params.city).map((s) => s.storeId);
  for (const storeId of storeIds) {
    const products = reportData.getTrackedBrandProducts(storeId, params.trackedBrand, params.days, params.keyword);
    for (const { productId, keywords } of products) {
      const transitions = reportData.getStockEvents(storeId, productId, keywords, params.days);
      const observations = reportData.getStockObservations(storeId, productId, keywords, params.days);
      rows.push(...mintStockoutAnomalyRows(transitions, observations, { storeId, productId, keyword: keywords[0] }, registry));
    }
  }

  reportData.close();
  return rows.sort((a, b) => a.day.localeCompare(b.day));
}
