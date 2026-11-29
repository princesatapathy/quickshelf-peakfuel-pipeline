export type WorkCell = {
  storeId: string;
  keyword: string;
  day: string;
  page: number;
};

export function workCellKey(cell: WorkCell): string {
  return `${cell.storeId}|${cell.keyword}|${cell.day}|${cell.page}`;
}

export function buildWorkQueue(fullGrid: WorkCell[], doneKeys: Set<string>): WorkCell[] {
  return fullGrid.filter((cell) => !doneKeys.has(workCellKey(cell)));
}

const RESULTS_PER_PAGE = 8;
const MAX_PAGES_PER_SEARCH = 3;

export function derivePageCountFromTotal(total: number): number {
  return Math.min(MAX_PAGES_PER_SEARCH, Math.ceil(total / RESULTS_PER_PAGE));
}
