import { isCompositionAnomalous } from "./composition-anomaly.ts";

// A flag off a 1-2 sample history is noise, not a real onset -- confirmed live: the real
// Brawn-push series flags a false positive on 11-02 off a single-sample history, well before
// the real push on 11-11. Same guard pattern as price-anomaly.ts's MIN_HISTORY_LENGTH_FOR_ANOMALY_CHECK.
const MIN_HISTORY_LENGTH_FOR_ONSET = 3;

export function computeSponsoredBrandShare(sponsoredItems: { brand: string }[], brand: string): number | null {
  if (sponsoredItems.length === 0) return null;
  const brandCount = sponsoredItems.filter((item) => item.brand === brand).length;
  return brandCount / sponsoredItems.length;
}

export interface CompetitorOnset {
  onsetDay: string;
  currentlyOngoing: boolean;
}

// isCompositionAnomalous (unchanged) compares each day against a rolling history that keeps
// absorbing the push itself, so on a sustained takeover it can go quiet again a few days in
// (confirmed against the real Brawn-push data -- fires 11-11/11-12, quiet by 11-13/11-14
// despite share staying at 1.0). This wraps it: the ONSET day is still found by that same
// rolling check (first day it fires), but "is it still happening" is answered by comparing
// today's share against the frozen pre-onset baseline instead of the diluted rolling one.
export function findCompetitorOnset(dailyShares: { day: string; share: number }[], brand: string): CompetitorOnset | null {
  const rollingHistory: number[] = [];
  let onsetIndex = -1;

  for (let i = 0; i < dailyShares.length; i++) {
    if (
      onsetIndex === -1 &&
      rollingHistory.length >= MIN_HISTORY_LENGTH_FOR_ONSET &&
      isCompositionAnomalous(brand, rollingHistory, dailyShares[i].share).anomalous
    ) {
      onsetIndex = i;
    }
    rollingHistory.push(dailyShares[i].share);
  }

  if (onsetIndex === -1) return null;

  const preOnsetBaseline = dailyShares.slice(0, onsetIndex).map((entry) => entry.share);
  const lastShare = dailyShares[dailyShares.length - 1].share;
  const currentlyOngoing = isCompositionAnomalous(brand, preOnsetBaseline, lastShare).anomalous;

  return { onsetDay: dailyShares[onsetIndex].day, currentlyOngoing };
}
