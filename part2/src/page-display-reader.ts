import { resolvePageDisplay, type PageDisplay } from "./confidence-meter.ts";
import type { TierBItem } from "./tier-b-store.ts";

export type TierBHistoryReader = {
  getPromotedPageHistory(storeId: string, keyword: string, page: number): { day: string; items: TierBItem[] }[];
};

export function getPageDisplay(
  tierBStore: TierBHistoryReader,
  storeId: string,
  keyword: string,
  page: number,
  displayDay: string,
): PageDisplay<TierBItem[]> {
  const history = tierBStore.getPromotedPageHistory(storeId, keyword, page);

  const freshEntry = history.find((entry) => entry.day === displayDay);
  const freshRow = freshEntry ? { day: freshEntry.day, data: freshEntry.items } : null;

  const priorSuccessfulRows = history
    .filter((entry) => entry.day < displayDay)
    .map((entry) => ({ day: entry.day, data: entry.items }));

  return resolvePageDisplay(displayDay, freshRow, priorSuccessfulRows);
}
