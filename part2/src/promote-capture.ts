import { computeAssembledItemCount, type SiblingPageRow } from "./assembled-item-count.ts";
import { type CaptureOutcome } from "./capture-store.ts";
import { type CoverageOutcome } from "./coverage-table.ts";
import { assessPageQuality } from "./page-quality-gate.ts";
import { isBatchCorrupted } from "./batch-anomaly.ts";
import { isPriceAnomalous, isPriceOutOfMrpBounds } from "./price-anomaly.ts";
import { parseQuickshelfSearchResponse, type ParsedSearchResultItem } from "./quickshelf-parser.ts";
import type { TierBItem, TierBPageOutcome } from "./tier-b-store.ts";
import { derivePageCountFromTotal } from "./work-queue.ts";

export type CaptureStoreReader = {
  getAllSuccessRowsOrderedByDay(): CaptureOutcome[];
  getAllNonSuccessRowsOrderedByDay(): CaptureOutcome[];
  getSiblingRows(storeId: string, keyword: string, day: string): CaptureOutcome[];
};

export type TierBStoreWriter = {
  getPageOutcome(cell: { storeId: string; keyword: string; day: string; page: number }): "promoted" | "rejected" | null;
  promotePage(
    pageRecord: {
      storeId: string;
      keyword: string;
      day: string;
      page: number;
      outcome: "promoted" | "rejected";
      reason: string | null;
      total: number | null;
      hasNext: boolean | null;
    },
    items: TierBItem[],
  ): void;
  getMostRecentPromotedBatch(storeId: string, keyword: string, page: number, beforeDay: string): TierBItem[] | null;
  getAllPageOutcomes(): { storeId: string; keyword: string; day: string; page: number; outcome: TierBPageOutcome }[];
};

export type CoverageTableWriter = {
  rebuildFromScratch(cellDayOutcomes: { storeId: string; keyword: string; day: string; outcome: CoverageOutcome }[]): void;
};

export type PromotionSummary = {
  promoted: number;
  rejectedByReason: Record<string, number>;
};

function toTierBItem(item: ParsedSearchResultItem): TierBItem {
  return {
    position: item.position,
    productId: item.productId,
    title: item.title,
    brand: item.brand,
    price: item.price,
    mrp: item.mrp,
    inStock: item.inStock,
    sponsored: item.sponsored,
  };
}

function toSiblingPageRow(row: CaptureOutcome): SiblingPageRow {
  const resultCount =
    row.status === "success" && row.rawResponse !== null
      ? (JSON.parse(row.rawResponse).results?.length ?? 0)
      : 0;
  return { page: row.page, status: row.status, resultCount };
}

function reject(reason: string, summary: PromotionSummary): void {
  summary.rejectedByReason[reason] = (summary.rejectedByReason[reason] ?? 0) + 1;
}

// Below this many prior observations, the z-score check is too sensitive to be meaningful.
const MIN_HISTORY_LENGTH_FOR_ANOMALY_CHECK = 8;

export function promoteAllPendingCaptures(
  captureStore: CaptureStoreReader,
  tierBStore: TierBStoreWriter,
  coverageTable: CoverageTableWriter,
): PromotionSummary {
  const summary: PromotionSummary = { promoted: 0, rejectedByReason: {} };

  // Keyed `storeId|productId`; includes any validly-priced item regardless of its page's own outcome.
  const priceHistory = new Map<string, number[]>();
  // Held back until the day changes, so same-day rows never see each other's prices regardless of row order.
  let pendingDay: string | null = null;
  let pendingDayPrices: { key: string; price: number }[] = [];

  function flushPendingDay(): void {
    for (const { key, price } of pendingDayPrices) {
      const history = priceHistory.get(key) ?? [];
      history.push(price);
      priceHistory.set(key, history);
    }
    pendingDayPrices = [];
  }

  for (const row of captureStore.getAllSuccessRowsOrderedByDay()) {
    if (pendingDay !== null && row.day !== pendingDay) flushPendingDay();
    pendingDay = row.day;

    const cell = { storeId: row.storeId, keyword: row.keyword, day: row.day, page: row.page };
    const parsed = parseQuickshelfSearchResponse(JSON.parse(row.rawResponse ?? "{}"));
    const items = parsed.isSoftFailure ? [] : parsed.results;

    const rawSiblingRows = captureStore.getSiblingRows(row.storeId, row.keyword, row.day);
    const expectedPageCount = Math.max(1, derivePageCountFromTotal(row.total ?? 0));
    // A sibling page that has no Tier A row at all yet is still coming, not permanently
    // resolved -- deciding this page now could pass a total-mismatch check that a sibling
    // arriving later would have failed, with no later run ever revisiting the decision.
    // Deferring here (not just skipping the sibling in computeAssembledItemCount) is what
    // lets a later run reconsider once every expected page has at least been attempted.
    const allSiblingsAttempted = rawSiblingRows.length >= expectedPageCount;

    if (tierBStore.getPageOutcome(cell) === null && allSiblingsAttempted) {
      const siblingRows = rawSiblingRows.map(toSiblingPageRow);
      const assembledCount = computeAssembledItemCount(siblingRows, row.total ?? 0);

      const gateResult = assessPageQuality(parsed, assembledCount);
      if (!gateResult.passed) {
        const reason = `rejected:quality_gate:${gateResult.reason}`;
        tierBStore.promotePage({ ...cell, outcome: "rejected", reason, total: row.total, hasNext: row.hasNext }, []);
        reject(reason, summary);
      } else {
        const invalidItem = items.find((item) => isPriceOutOfMrpBounds(item.price, item.mrp));
        const anomalousItem = invalidItem
          ? undefined
          : items.find((item) => {
              const history = priceHistory.get(`${row.storeId}|${item.productId}`) ?? [];
              return history.length >= MIN_HISTORY_LENGTH_FOR_ANOMALY_CHECK && isPriceAnomalous(history, item.price);
            });

        if (invalidItem !== undefined) {
          tierBStore.promotePage({ ...cell, outcome: "rejected", reason: "rejected:price_invalid", total: row.total, hasNext: row.hasNext }, []);
          reject("rejected:price_invalid", summary);
        } else if (anomalousItem !== undefined) {
          tierBStore.promotePage({ ...cell, outcome: "rejected", reason: "rejected:price_anomaly", total: row.total, hasNext: row.hasNext }, []);
          reject("rejected:price_anomaly", summary);
        } else {
          const tierBItems = items.map(toTierBItem);
          const priorBatch = tierBStore.getMostRecentPromotedBatch(row.storeId, row.keyword, row.page, row.day) ?? [];
          if (isBatchCorrupted(tierBItems, priorBatch)) {
            tierBStore.promotePage({ ...cell, outcome: "rejected", reason: "rejected:batch_anomaly", total: row.total, hasNext: row.hasNext }, []);
            reject("rejected:batch_anomaly", summary);
          } else {
            tierBStore.promotePage({ ...cell, outcome: "promoted", reason: null, total: row.total, hasNext: row.hasNext }, tierBItems);
            summary.promoted += 1;
          }
        }
      }
    }

    for (const item of items) {
      if (!isPriceOutOfMrpBounds(item.price, item.mrp)) {
        pendingDayPrices.push({ key: `${row.storeId}|${item.productId}`, price: item.price });
      }
    }
  }
  flushPendingDay();

  rebuildCoverage(captureStore, tierBStore, coverageTable);

  return summary;
}

// A cell-day is a failure if any of its pages were dead, failed, or rejected.
function rebuildCoverage(captureStore: CaptureStoreReader, tierBStore: TierBStoreWriter, coverageTable: CoverageTableWriter): void {
  const dayHasFailure = new Map<string, boolean>();

  function markDay(storeId: string, keyword: string, day: string, isFailure: boolean): void {
    const key = `${storeId}|${keyword}|${day}`;
    dayHasFailure.set(key, (dayHasFailure.get(key) ?? false) || isFailure);
  }

  for (const row of captureStore.getAllNonSuccessRowsOrderedByDay()) {
    markDay(row.storeId, row.keyword, row.day, true);
  }
  for (const page of tierBStore.getAllPageOutcomes()) {
    markDay(page.storeId, page.keyword, page.day, page.outcome === "rejected");
  }

  const cellDayOutcomes = [...dayHasFailure.entries()]
    .map(([key, isFailure]) => {
      const [storeId, keyword, day] = key.split("|");
      return { storeId, keyword, day, outcome: (isFailure ? "failure" : "success") as CoverageOutcome };
    })
    .sort(
      (a, b) =>
        a.storeId.localeCompare(b.storeId) || a.keyword.localeCompare(b.keyword) || a.day.localeCompare(b.day),
    );

  coverageTable.rebuildFromScratch(cellDayOutcomes);
}
