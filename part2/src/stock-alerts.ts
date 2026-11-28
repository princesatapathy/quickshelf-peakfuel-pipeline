import type { TierBItem } from "./tier-b-store.ts";

// S07 and S03 share identical lat/lng in /v1/stores -- the same physical store under
// two IDs (knowledgebase.md) -- so a persistence chain must treat them as one.
const STORE_ALIASES: Record<string, string> = { S07: "S03" };

function canonicalStoreId(storeId: string): string {
  return STORE_ALIASES[storeId] ?? storeId;
}

export interface DayKeyedItems {
  day: string;
  storeId: string;
  items: TierBItem[];
}

export interface StockAlert {
  storeId: string;
  productId: string;
  title: string;
  persistentSinceDay: string;
}

// Flags a brand's own item only when it is out of stock on both the display day and the
// most recent prior real day for the same (store, product) -- a persistent stockout, not
// one of the mock's independent 8%-per-item noise events (quickshelf_mock.py:91). A single
// day's OOS needs two such events in a row (~0.64% expected) to false-positive here.
export function findPersistentStockouts(
  latest: DayKeyedItems,
  previous: DayKeyedItems | null,
  trackedBrand: string,
): StockAlert[] {
  if (previous === null) return [];
  if (canonicalStoreId(latest.storeId) !== canonicalStoreId(previous.storeId)) return [];

  const previousOosProductIds = new Set(
    previous.items.filter((item) => item.brand === trackedBrand && !item.inStock).map((item) => item.productId),
  );

  return latest.items
    .filter((item) => item.brand === trackedBrand && !item.inStock && previousOosProductIds.has(item.productId))
    .map((item) => ({
      storeId: latest.storeId,
      productId: item.productId,
      title: item.title,
      persistentSinceDay: previous.day,
    }));
}
