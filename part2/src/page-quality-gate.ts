import type { ParsedSearchPage } from "./quickshelf-parser.ts";

const RESULTS_PER_PAGE = 8;

export type QualityGateFailureReason = "missing_total" | "has_next_mismatch" | "non_contiguous_positions" | "total_mismatch";

export type QualityGateResult = { passed: true } | { passed: false; reason: QualityGateFailureReason };

function hasContiguousPositions(page: number, results: { position: number }[]): boolean {
  const expectedStart = (page - 1) * RESULTS_PER_PAGE + 1;
  return results.every((item, index) => item.position === expectedStart + index);
}

export function assessPageQuality(
  parsed: ParsedSearchPage,
  assembledItemCountAcrossCapturedPages: number | null,
): QualityGateResult {
  if (parsed.isSoftFailure) {
    return { passed: false, reason: "missing_total" };
  }

  const expectedHasNext = parsed.page * RESULTS_PER_PAGE < parsed.total;
  if (parsed.hasNext !== expectedHasNext) {
    return { passed: false, reason: "has_next_mismatch" };
  }

  if (!hasContiguousPositions(parsed.page, parsed.results)) {
    return { passed: false, reason: "non_contiguous_positions" };
  }

  if (assembledItemCountAcrossCapturedPages !== null && assembledItemCountAcrossCapturedPages !== parsed.total) {
    return { passed: false, reason: "total_mismatch" };
  }

  return { passed: true };
}
