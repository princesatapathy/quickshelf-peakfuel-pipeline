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

// 2 consecutive days was the first cut; measured directly against the real captures.db
// (6 flagged alerts) it let 4 noise cases through -- each of those is OOS on exactly the
// last 2 measured days, while the 2 real cases (P001 @ S04/S05, the hero stockout) are OOS
// on 4 straight days. A 3-day requirement separates them cleanly on this real data, matching
// the independent measurement in the parallel session's Chatlog (a 3+-day streak keeps the
// real hero case and drops ~1% residual noise). Same MIN_HISTORY-style guard pattern as
// competitor-onset.ts's MIN_HISTORY_LENGTH_FOR_ONSET and price-anomaly.ts's
// MIN_HISTORY_LENGTH_FOR_ANOMALY_CHECK -- disclosed as an after-the-fact addition, not
// pre-approved, same as those.
export const MIN_CONSECUTIVE_OOS_DAYS = 3;

// Flags a brand's own item only when it is out of stock on the display day AND on the
// MIN_CONSECUTIVE_OOS_DAYS-1 nearest prior real days for the same (store, product) -- a
// persistent stockout, not one of the mock's independent 8%-per-item noise events
// (quickshelf_mock.py:91). priorDays is ordered most-recent-first; fewer entries than needed
// means persistence can't yet be confirmed, so nothing is flagged.
export function findPersistentStockouts(latest: DayKeyedItems, priorDays: DayKeyedItems[], trackedBrand: string): StockAlert[] {
  const neededPriorDays = MIN_CONSECUTIVE_OOS_DAYS - 1;
  if (priorDays.length < neededPriorDays) return [];

  const relevantPriorDays = priorDays.slice(0, neededPriorDays);
  if (relevantPriorDays.some((day) => canonicalStoreId(day.storeId) !== canonicalStoreId(latest.storeId))) return [];

  const oosProductIdSetsByDay = relevantPriorDays.map(
    (day) => new Set(day.items.filter((item) => item.brand === trackedBrand && !item.inStock).map((item) => item.productId)),
  );

  return latest.items
    .filter((item) => item.brand === trackedBrand && !item.inStock && oosProductIdSetsByDay.every((set) => set.has(item.productId)))
    .map((item) => ({
      storeId: latest.storeId,
      productId: item.productId,
      title: item.title,
      persistentSinceDay: relevantPriorDays[relevantPriorDays.length - 1].day,
    }));
}
