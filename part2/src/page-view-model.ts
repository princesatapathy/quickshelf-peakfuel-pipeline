// Wiring only -- not unit-tested, same precedent as crawler-main.ts/promote-capture.ts.
//
// Real data, no stub: calls the shared metric module's report-data.ts directly.
import { DatabaseSync } from "node:sqlite";
import { openReportData } from "./report-data.ts";
import { openReferenceDataStore } from "./reference-data.ts";
import { dedupeStoresByLocation } from "./visibility-metrics.ts";

const TRACKED_BRAND = "Peakfuel";

export interface CoverageSummary {
  measuredCells: number;
  totalCells: number;
}

export interface GroundLostRow {
  cellKey: string;
  storeId: string;
  keyword: string;
  city: string;
  weight: number;
  dropMagnitude: number | null;
  cause: string;
}

export interface PageViewModel {
  displayDay: string;
  headline: string;
  trend: ReturnType<ReturnType<typeof openReportData>["buildDailyVisibilityReport"]>["trend"];
  ownedDrops: GroundLostRow[];
  rentedDrops: GroundLostRow[];
  stockoutAlerts: { storeId: string; productId: string; title: string; consecutiveOosDays: number }[];
  dominanceAlerts: { city: string; keyword: string; brand: string; consecutiveDominantDays: number }[];
  coverage: CoverageSummary;
}

function readPromotedDays(db: InstanceType<typeof DatabaseSync>): string[] {
  const rows = db.prepare(`SELECT DISTINCT day FROM tier_b_pages WHERE outcome = 'promoted' ORDER BY day ASC`).all() as { day: string }[];
  return rows.map((r) => r.day);
}

function titleForProduct(db: InstanceType<typeof DatabaseSync>, productId: string): string {
  const row = db.prepare(`SELECT title FROM tier_b_items WHERE product_id = ? LIMIT 1`).get(productId) as { title: string } | undefined;
  return row?.title ?? productId;
}

function withCityAndStore<T extends { cellKey: string }>(rows: T[], cityByCanonicalId: Map<string, string>, canonicalByStoreId: Map<string, string>): (T & { storeId: string; keyword: string; city: string })[] {
  return rows.map((row) => {
    const [storeId, ...rest] = row.cellKey.split("|");
    const keyword = rest.join("|");
    const canonicalId = canonicalByStoreId.get(storeId) ?? storeId;
    return { ...row, storeId, keyword, city: cityByCanonicalId.get(canonicalId) ?? "" };
  });
}

export function buildPageViewModel(dbPath: string): PageViewModel {
  const db = new DatabaseSync(dbPath);
  const days = readPromotedDays(db);
  const displayDay = days[days.length - 1];
  if (!displayDay) {
    db.close();
    throw new Error("No promoted Tier B data exists yet -- run the crawler and promotion pipeline first.");
  }

  const referenceStore = openReferenceDataStore(dbPath);
  const stores = referenceStore.getStores();
  const keywords = referenceStore.getKeywords();
  const canonicalByStoreId = dedupeStoresByLocation(stores);
  const cityByCanonicalId = new Map(stores.map((s) => [canonicalByStoreId.get(s.storeId) ?? s.storeId, s.city]));
  referenceStore.close();

  const physicalStoreIds = new Set(canonicalByStoreId.values());
  const totalCells = physicalStoreIds.size * keywords.length;

  const promotedPage1Today = db
    .prepare(`SELECT store_id, keyword FROM tier_b_pages WHERE outcome = 'promoted' AND page = 1 AND day = ?`)
    .all(displayDay) as { store_id: string; keyword: string }[];
  const measuredCells = new Set(promotedPage1Today.map((r) => `${canonicalByStoreId.get(r.store_id) ?? r.store_id}|${r.keyword}`)).size;

  const reportData = openReportData(dbPath);
  const report = reportData.buildDailyVisibilityReport(TRACKED_BRAND, days);
  reportData.close();

  const stockoutAlerts = report.stockoutAlerts.map((alert) => ({
    storeId: alert.storeId,
    productId: alert.productId,
    title: titleForProduct(db, alert.productId),
    consecutiveOosDays: alert.consecutiveOosDays,
  }));

  const ownedDrops = withCityAndStore(report.ownedDrops, cityByCanonicalId, canonicalByStoreId);
  const rentedDrops = withCityAndStore(report.rentedDrops, cityByCanonicalId, canonicalByStoreId);

  db.close();

  return {
    displayDay: report.asOfDay,
    headline: report.headline,
    trend: report.trend,
    ownedDrops,
    rentedDrops,
    stockoutAlerts,
    dominanceAlerts: report.dominanceAlerts,
    coverage: { measuredCells, totalCells },
  };
}
