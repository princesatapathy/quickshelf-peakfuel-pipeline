export interface CellDelta {
  storeId: string;
  keyword: string;
  city: string;
  deltaSharePct: number;
  weightedImpact: number;
}

// "Where did we lose ground" -- drops anything that isn't a real loss, ranks the rest by
// weighted impact (most negative/biggest first). Agnostic to whether deltaSharePct and
// weightedImpact came from the stub or the real shared metric module.
export function rankGroundLost(deltas: CellDelta[], topN: number): CellDelta[] {
  return deltas
    .filter((delta) => delta.deltaSharePct < 0)
    .sort((a, b) => a.weightedImpact - b.weightedImpact)
    .slice(0, topN);
}
