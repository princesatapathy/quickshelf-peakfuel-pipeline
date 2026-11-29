import { openTierBStore } from "./tier-b-store.ts";
import { openReportData } from "./report-data.ts";
import { describeDataset } from "./describe-dataset.ts";
import type { CitationRegistry, CitedRow, CitedValue, EntityFields } from "./row-citation-registry.ts";

export type GetFilteredRowsParams = { store?: string; keyword?: string; day?: string; page?: number };

export type MintedRow = CitedRow & { rowId: string };

export interface GetFilteredRowsResult {
  rows: MintedRow[];
  totalMatchingItems: number;
  truncated: boolean;
}

// Lowered from 100: a live call with the old cap produced a single request of
// 26,845 tokens against Groq's free-tier 8,000 TPM limit -- 100 rows of
// citable data, each with its own metricKey/entityFields, was always going
// to be too many tokens once the system prompt and tool schemas are added on
// top. totalMatchingItems/truncated make the cap visible to the model
// instead of a silent data loss.
const DEFAULT_ITEM_CAP = 15;

export function getFilteredRows(dbPath: string, params: GetFilteredRowsParams, registry: CitationRegistry, itemCap = DEFAULT_ITEM_CAP): GetFilteredRowsResult {
  if (!params.store && !params.keyword && !params.day) {
    throw new Error("getFilteredRows requires at least one of store, keyword, or day to narrow the query");
  }

  const dataset = describeDataset(dbPath);
  const physicalStoreIds = new Set(dataset.stores.map((s) => s.storeId));

  // Resolve an alias to its canonical id so the result is labeled with the physical
  // store's real id, never the alias, and so no-store queries never list the same
  // physical location twice under two different ids.
  let resolvedStore: string | undefined;
  if (params.store) {
    const reportData = openReportData(dbPath);
    resolvedStore = reportData.resolveStore(params.store).canonicalStore;
    reportData.close();
  }

  const tierBStore = openTierBStore(dbPath);
  const pages = tierBStore.getAllPromotedPages().filter(
    (p) =>
      (resolvedStore ? p.storeId === resolvedStore : physicalStoreIds.has(p.storeId)) &&
      (!params.keyword || p.keyword === params.keyword) &&
      (!params.day || p.day === params.day) &&
      (params.page === undefined || p.page === params.page),
  );
  tierBStore.close();

  const rows: MintedRow[] = [];
  let totalMatchingItems = 0;

  for (const page of pages) {
    for (const item of page.items) {
      totalMatchingItems += 1;
      if (totalMatchingItems > itemCap) continue;

      const entityFields: EntityFields = { storeId: page.storeId, keyword: page.keyword, productId: item.productId };
      const baseKey = { day: page.day, productId: item.productId, ...entityFields };

      rows.push(mintField(registry, "price", item.price === null ? "—" : String(item.price), item.price === null ? { kind: "not_measured" } : { kind: "number", value: item.price }, baseKey, entityFields));
      rows.push(mintField(registry, "in_stock", item.inStock === null ? "—" : String(item.inStock), item.inStock === null ? { kind: "not_measured" } : { kind: "categorical", value: item.inStock }, baseKey, entityFields));
      rows.push(mintField(registry, "sponsored", item.sponsored === null ? "—" : String(item.sponsored), item.sponsored === null ? { kind: "not_measured" } : { kind: "categorical", value: item.sponsored }, baseKey, entityFields));
    }
  }

  return { rows, totalMatchingItems, truncated: totalMatchingItems > itemCap };
}

function mintField(
  registry: CitationRegistry,
  metric: string,
  display: string,
  value: CitedValue,
  baseKey: Record<string, unknown>,
  entityFields: EntityFields,
): MintedRow {
  const row: CitedRow = { label: metric, display, metricKey: { metric, ...baseKey } as CitedRow["metricKey"], value, entityFields };
  return { ...row, rowId: registry.mint(row) };
}
