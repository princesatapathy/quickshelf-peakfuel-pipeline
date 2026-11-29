export const COMPOSITION_Z_SCORE_CUTOFF = 2.5;
export const COMPOSITION_FLAT_BASELINE_ABSOLUTE_THRESHOLD = 0.05;

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function stdDev(values: number[], avg: number): number {
  const variance = values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export interface CompositionAnomalyResult {
  anomalous: boolean;
  brand?: string;
}

// Compares strictly against this brand's own rolling baseline, never a uniform
// "equal share" expectation — Peakfuel's real baseline sits far below an equal
// split by construction (quickshelf_mock.py:76), so a uniform-expectation
// comparison would flag its permanently-low normal share as anomalous forever.
export function isCompositionAnomalous(
  brand: string,
  brandShareHistory: number[],
  newShare: number
): CompositionAnomalyResult {
  if (brandShareHistory.length === 0) {
    return { anomalous: false };
  }
  const avg = mean(brandShareHistory);
  const sd = stdDev(brandShareHistory, avg);
  const anomalous =
    sd === 0
      ? Math.abs(newShare - avg) > COMPOSITION_FLAT_BASELINE_ABSOLUTE_THRESHOLD
      : Math.abs(newShare - avg) / sd > COMPOSITION_Z_SCORE_CUTOFF;
  return anomalous ? { anomalous: true, brand } : { anomalous: false };
}
