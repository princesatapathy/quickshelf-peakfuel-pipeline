// Wiring only -- not unit-tested, same precedent as crawler-main.ts/promote-capture.ts.
//
// Real data, no stub: the parallel session's shared metric module (visibility-metrics.ts +
// its report-data.ts wiring) landed, so this file calls it directly instead of metrics-stub.ts.
import { DatabaseSync } from "node:sqlite";
import { buildDailyVisibilityReport, type DailyVisibilityReport } from "./report-data.ts";
import { openReferenceDataStore } from "./reference-data.ts";

const TRACKED_BRAND = "Peakfuel";
const STORE_ALIASES: Record<string, string> = { S07: "S03" };
function canonicalStoreId(storeId: string): string {
  return STORE_ALIASES[storeId] ?? storeId;
}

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

function readPromotedDaysAndCoverage(db: InstanceType<typeof DatabaseSync>) {
  const rows = db.prepare(`SELECT store_id, keyword, day, page, outcome FROM tier_b_pages ORDER BY day ASC`).all() as {
    store_id: string;
    keyword: string;
    day: string;
    page: number;
    outcome: string;
  }[];

  const days = [...new Set(rows.filter((r) => r.outcome === "promoted").map((r) => r.day))].sort();
  const displayDay = days[days.length - 1];

  const totalCells = new Set(rows.filter((r) => r.outcome === "promoted").map((r) => `${canonicalStoreId(r.store_id)}|${r.keyword}`)).size;
  const measuredCells = new Set(
    rows.filter((r) => r.outcome === "promoted" && r.page === 1 && r.day === displayDay).map((r) => `${canonicalStoreId(r.store_id)}|${r.keyword}`),
  ).size;

  return { days, displayDay, coverage: { measuredCells, totalCells } };
}

function titleForProduct(db: InstanceType<typeof DatabaseSync>, productId: string): string {
  const row = db.prepare(`SELECT title FROM tier_b_items WHERE product_id = ? LIMIT 1`).get(productId) as { title: string } | undefined;
  return row?.title ?? productId;
}

export function buildPageViewModel(dbPath: string): PageViewModel {
  const db = new DatabaseSync(dbPath);
  const { days, displayDay, coverage } = readPromotedDaysAndCoverage(db);
  if (!displayDay) {
    db.close();
    throw new Error("No promoted Tier B data exists yet -- run the crawler and promotion pipeline first.");
  }

  const report = buildDailyVisibilityReport(dbPath, TRACKED_BRAND, days);
  const stockoutAlerts = report.stockoutAlerts.map((alert) => ({ ...alert, title: titleForProduct(db, alert.productId) }));

  const referenceStore = openReferenceDataStore(dbPath);
  const cityByStoreId = new Map(referenceStore.getStores().map((s) => [canonicalStoreId(s.storeId), s.city]));
  referenceStore.close();
  const groundLost = report.groundLost.map((entry) => {
    const [storeId, ...rest] = entry.cellKey.split("|");
    const keyword = rest.join("|");
    return { ...entry, storeId, keyword, city: cityByStoreId.get(canonicalStoreId(storeId)) ?? "" };
  });

  db.close();

  return {
    displayDay: report.asOfDay,
    headline: report.headline,
    trend: report.trend,
    groundLost,
    stockoutAlerts,
    dominanceAlerts: report.dominanceAlerts,
    coverage,
  };
}
