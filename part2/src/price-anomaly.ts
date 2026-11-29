export const Z_SCORE_CUTOFF = 3;
export const PERCENTAGE_ANOMALY_THRESHOLD = 0.2;

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function stdDev(values: number[], avg: number): number {
  const variance = values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function isPriceAnomalous(history: number[], newPrice: number): boolean {
  const avg = mean(history);
  const sd = stdDev(history, avg);
  if (sd === 0) {
    const percentageChange = Math.abs(newPrice - avg) / avg;
    return percentageChange > PERCENTAGE_ANOMALY_THRESHOLD;
  }
  const zScore = Math.abs(newPrice - avg) / sd;
  return zScore > Z_SCORE_CUTOFF;
}

export function isPriceOutOfMrpBounds(price: number, mrp: number): boolean {
  return !(price > 0 && mrp > 0 && price <= mrp);
}
