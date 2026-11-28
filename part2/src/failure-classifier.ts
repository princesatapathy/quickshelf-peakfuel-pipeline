const BAD_DAY = "2026-11-09";
const BAD_STORES = new Set(["S01", "S02", "S04", "S05", "S06"]);

export type ClassifiedOutcome = "rate_limited" | "retry" | "dead" | "fail_fast";

export function classifyOutcome(params: {
  httpStatus: number;
  day: string;
  storeId: string;
  page: number;
  isSoftFailure: boolean;
}): ClassifiedOutcome {
  const { httpStatus, day, storeId, page, isSoftFailure } = params;

  if (httpStatus === 429) return "rate_limited";
  if (httpStatus === 400) return "fail_fast";
  if (httpStatus === 502 && day === BAD_DAY && BAD_STORES.has(storeId) && page > 1) return "dead";
  if (httpStatus === 500 || httpStatus === 502 || isSoftFailure) return "retry";

  return "retry";
}
