import { derivePageCountFromTotal } from "./work-queue.ts";

export type SiblingPageRow = {
  page: number;
  status: "success" | "dead" | "failed";
  resultCount: number;
};

export function computeAssembledItemCount(siblingRows: SiblingPageRow[], total: number): number | null {
  const expectedPageCount = Math.max(1, derivePageCountFromTotal(total));

  let sum = 0;
  for (let page = 1; page <= expectedPageCount; page++) {
    const row = siblingRows.find((r) => r.page === page);
    if (!row || row.status !== "success") return null;
    sum += row.resultCount;
  }
  return sum;
}
