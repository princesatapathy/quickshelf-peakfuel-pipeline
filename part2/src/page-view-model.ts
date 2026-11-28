// Wiring only -- not unit-tested, same precedent as crawler-main.ts/promote-capture.ts.
//
// Real data, no stub: the parallel session's shared metric module (visibility-metrics.ts +
// its report-data.ts wiring) landed, so this file calls it directly instead of metrics-stub.ts.
import { DatabaseSync } from "node:sqlite";
import { buildDailyVisibilityReport, type DailyVisibilityReport } from "./report-data.ts";
import { openReferenceDataStore } from "./reference-data.ts";
import { dedupeStoresByLocation } from "./visibility-metrics.ts";

const TRACKED_BRAND = "Peakfuel";

export interface CoverageSummary {
  measuredCells: number;
  totalCells: number;
}

export interface PageViewModel {
  displayDay: string;
  headline: string;
  trend: DailyVisibilityReport["trend"];
  groundLost: (DailyVisibilityReport["groundLost"][number] & { storeId: string; keyword: string; city: string })[];
  stockoutAlerts: (DailyVisibilityReport["stockoutAlerts"][number] & { title: string })[];
  dominanceAlerts: DailyVisibilityReport["dominanceAlerts"];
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

  const report = buildDailyVisibilityReport(dbPath, TRACKED_BRAND, days);
  const stockoutAlerts = report.stockoutAlerts.map((alert) => ({ ...alert, title: titleForProduct(db, alert.productId) }));

  const groundLost = report.groundLost.map((entry) => {
    const [storeId, ...rest] = entry.cellKey.split("|");
    const keyword = rest.join("|");
    const canonicalId = canonicalByStoreId.get(storeId) ?? storeId;
    return { ...entry, storeId, keyword, city: cityByCanonicalId.get(canonicalId) ?? "" };
  });

  db.close();

  return {
    displayDay: report.asOfDay,
    headline: report.headline,
    trend: report.trend,
    groundLost,
    stockoutAlerts,
    dominanceAlerts: report.dominanceAlerts,
    coverage: { measuredCells, totalCells },
  };
}
