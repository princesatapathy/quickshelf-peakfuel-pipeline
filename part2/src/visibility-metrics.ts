export type VisibilityItem = { brand: string; sponsored: boolean };

export type CellVisibility = { ownedVisibility: number; rentedVisibility: number };

export function computeCellVisibility(page1Items: VisibilityItem[], trackedBrand: string): CellVisibility {
  const organicItems = page1Items.filter((item) => !item.sponsored);
  const sponsoredItems = page1Items.filter((item) => item.sponsored);

  const organicSlots = organicItems.filter((item) => item.brand === trackedBrand).length;
  const sponsoredSlots = sponsoredItems.filter((item) => item.brand === trackedBrand).length;

  return {
    ownedVisibility: organicItems.length > 0 ? organicSlots / organicItems.length : 0,
    rentedVisibility: sponsoredItems.length > 0 ? sponsoredSlots / sponsoredItems.length : 0,
  };
}

export type WeightedVisibilityPoint = {
  cellKey: string;
  weight: number;
  organicShare: number | null;
  sponsoredShare: number | null;
};

export type WeightedVisibilityRollup = {
  ownedVisibility: number | null;
  rentedVisibility: number | null;
  measuredWeightFraction: number;
};

export function computeWeightedVisibilityRollup(points: WeightedVisibilityPoint[]): WeightedVisibilityRollup {
  const totalWeight = points.reduce((sum, p) => sum + p.weight, 0);
  const measuredPoints = points.filter((p) => p.organicShare !== null && p.sponsoredShare !== null);
  const measuredWeight = measuredPoints.reduce((sum, p) => sum + p.weight, 0);

  function weightedAverage(select: (p: WeightedVisibilityPoint) => number): number | null {
    if (measuredWeight === 0) return null;
    const sum = measuredPoints.reduce((acc, p) => acc + select(p) * p.weight, 0);
    return sum / measuredWeight;
  }

  return {
    ownedVisibility: weightedAverage((p) => p.organicShare as number),
    rentedVisibility: weightedAverage((p) => p.sponsoredShare as number),
    measuredWeightFraction: totalWeight > 0 ? measuredWeight / totalWeight : 0,
  };
}

export type GroundLostEntry = {
  cellKey: string;
  weight: number;
  organicShareDelta: number | null;
  sponsoredShareDelta: number | null;
  weightedImpact: number | null;
};

export function computeGroundLost(current: WeightedVisibilityPoint[], baseline: WeightedVisibilityPoint[]): GroundLostEntry[] {
  const baselineByKey = new Map(baseline.map((p) => [p.cellKey, p]));

  const entries = current.map((point): GroundLostEntry => {
    const baselinePoint = baselineByKey.get(point.cellKey);
    const organicShareDelta =
      baselinePoint && point.organicShare !== null && baselinePoint.organicShare !== null
        ? point.organicShare - baselinePoint.organicShare
        : null;
    const sponsoredShareDelta =
      baselinePoint && point.sponsoredShare !== null && baselinePoint.sponsoredShare !== null
        ? point.sponsoredShare - baselinePoint.sponsoredShare
        : null;
    const weightedImpact = organicShareDelta !== null ? Math.abs(organicShareDelta) * point.weight : null;

    return { cellKey: point.cellKey, weight: point.weight, organicShareDelta, sponsoredShareDelta, weightedImpact };
  });

  return entries.sort((a, b) => {
    if (a.weightedImpact === null) return 1;
    if (b.weightedImpact === null) return -1;
    return b.weightedImpact - a.weightedImpact;
  });
}

export type VisibilityTrendPoint = {
  day: string;
  organicShare: number | null;
  sponsoredShare: number | null;
  measuredWeightFraction: number;
};

export type VisibilityTrendPointWithDelta = VisibilityTrendPoint & {
  organicDeltaFromPriorMeasuredDay: number | null;
  sponsoredDeltaFromPriorMeasuredDay: number | null;
};

export function computeVisibilityTrendSeries(dailyRollups: VisibilityTrendPoint[]): VisibilityTrendPointWithDelta[] {
  let priorMeasured: VisibilityTrendPoint | null = null;

  return dailyRollups.map((point) => {
    const organicDeltaFromPriorMeasuredDay =
      priorMeasured && point.organicShare !== null && priorMeasured.organicShare !== null
        ? point.organicShare - priorMeasured.organicShare
        : null;
    const sponsoredDeltaFromPriorMeasuredDay =
      priorMeasured && point.sponsoredShare !== null && priorMeasured.sponsoredShare !== null
        ? point.sponsoredShare - priorMeasured.sponsoredShare
        : null;

    if (point.organicShare !== null && point.sponsoredShare !== null) priorMeasured = point;

    return { ...point, organicDeltaFromPriorMeasuredDay, sponsoredDeltaFromPriorMeasuredDay };
  });
}

export function resolveDailyStockStatus(sightings: boolean[]): boolean | null {
  if (sightings.length === 0) return null;
  return sightings.some((inStock) => inStock);
}

export type StockObservation = { day: string; inStock: boolean | null };

export function detectSustainedStockout(
  observations: StockObservation[],
  minConsecutiveDays: number,
): { currentlyFlagged: boolean; consecutiveOosDays: number } {
  let streak = 0;
  for (const obs of observations) {
    if (obs.inStock === null) continue;
    streak = obs.inStock ? 0 : streak + 1;
  }
  return { currentlyFlagged: streak >= minConsecutiveDays, consecutiveOosDays: streak };
}

export type StockTransitionEvent = { day: string; transition: "in_stock_to_out" | "out_to_in_stock" };

export function detectStockTransitions(observations: StockObservation[]): StockTransitionEvent[] {
  const events: StockTransitionEvent[] = [];
  let priorKnown: boolean | null = null;

  for (const obs of observations) {
    if (obs.inStock === null) continue;
    if (priorKnown !== null && obs.inStock !== priorKnown) {
      events.push({ day: obs.day, transition: obs.inStock ? "out_to_in_stock" : "in_stock_to_out" });
    }
    priorKnown = obs.inStock;
  }

  return events;
}

export type SponsoredDominanceObservation = {
  day: string;
  // Carried separately from `dominantBrand` so a genuinely measured day with zero
  // sponsored activity (dominantBrand null, but real data) correctly breaks a streak,
  // while a day with no capture at all (also dominantBrand null) does not.
  measured: boolean;
  dominantBrand: string | null;
  totalSponsoredSlots: number;
  dominantBrandSlots: number;
};

function isDominant(obs: SponsoredDominanceObservation, minShareOfSlots: number): boolean {
  return obs.dominantBrand !== null && obs.totalSponsoredSlots > 0 && obs.dominantBrandSlots / obs.totalSponsoredSlots >= minShareOfSlots;
}

export function detectSustainedSponsoredDominance(
  observations: SponsoredDominanceObservation[],
  minConsecutiveDays: number,
  minShareOfSlots: number,
): { currentlyFlagged: boolean; dominantBrand: string | null; consecutiveDominantDays: number } {
  let streak = 0;
  let streakBrand: string | null = null;

  for (const obs of observations) {
    if (!obs.measured) continue;
    if (isDominant(obs, minShareOfSlots) && obs.dominantBrand === streakBrand) {
      streak += 1;
    } else if (isDominant(obs, minShareOfSlots)) {
      streak = 1;
      streakBrand = obs.dominantBrand;
    } else {
      streak = 0;
      streakBrand = null;
    }
  }

  return {
    currentlyFlagged: streak >= minConsecutiveDays,
    dominantBrand: streak >= minConsecutiveDays ? streakBrand : null,
    consecutiveDominantDays: streak >= minConsecutiveDays ? streak : 0,
  };
}

export function detectSponsoredDominanceOnsets(
  observations: SponsoredDominanceObservation[],
  minConsecutiveDays: number,
  minShareOfSlots: number,
): { day: string; brand: string }[] {
  const onsets: { day: string; brand: string }[] = [];
  let streak = 0;
  let streakBrand: string | null = null;

  for (const obs of observations) {
    if (!obs.measured) continue;
    if (isDominant(obs, minShareOfSlots) && obs.dominantBrand === streakBrand) {
      streak += 1;
    } else if (isDominant(obs, minShareOfSlots)) {
      streak = 1;
      streakBrand = obs.dominantBrand;
    } else {
      streak = 0;
      streakBrand = null;
      continue;
    }

    if (streak === minConsecutiveDays && obs.dominantBrand !== null) onsets.push({ day: obs.day, brand: obs.dominantBrand });
  }

  return onsets;
}

export function attributeGroundLostCause(
  entry: { cellKey: string },
  sustainedDominanceCellKeys: Set<string>,
  sustainedStockoutCellKeys: Set<string>,
): "competitor_push" | "stockout" | "unknown" {
  if (sustainedDominanceCellKeys.has(entry.cellKey)) return "competitor_push";
  if (sustainedStockoutCellKeys.has(entry.cellKey)) return "stockout";
  return "unknown";
}

const MEASURED_WEIGHT_FRACTION_FLOOR = 0.5;
const TREND_DELTA_NOISE_FLOOR = 0.02;

export type HeadlineInput = {
  organicTrendDelta: number | null;
  sponsoredTrendDelta: number | null;
  measuredWeightFraction: number;
  topGroundLost: GroundLostEntry[];
  sustainedStockouts: { cellKey: string }[];
  sustainedSponsoredDominance: { cellKey: string; brand: string }[];
};

export function computeHeadline(input: HeadlineInput): string {
  if (input.measuredWeightFraction < MEASURED_WEIGHT_FRACTION_FLOOR) {
    return "Not enough data was measured yesterday to give a reliable read.";
  }

  if (input.sustainedSponsoredDominance.length > 0) {
    return `${input.sustainedSponsoredDominance[0].brand} has been dominating sponsored slots for several days — check ad spend and competitor activity.`;
  }

  if (input.sustainedStockouts.length > 0) {
    const count = input.sustainedStockouts.length;
    return `${count} product${count === 1 ? "" : "s"} have been out of stock for several days — check inventory.`;
  }

  if (input.organicTrendDelta !== null && input.organicTrendDelta > TREND_DELTA_NOISE_FLOOR) {
    return "Visibility improved yesterday.";
  }

  if (input.organicTrendDelta !== null && input.organicTrendDelta < -TREND_DELTA_NOISE_FLOOR && input.topGroundLost[0]) {
    return `Visibility dropped yesterday, biggest loss at ${input.topGroundLost[0].cellKey}.`;
  }

  return "Visibility held steady yesterday.";
}

export function dedupeStoresByLocation(stores: { storeId: string; lat: number; lng: number }[]): Map<string, string> {
  const canonicalByLocation = new Map<string, string>();
  const result = new Map<string, string>();

  for (const store of stores) {
    const locationKey = `${store.lat},${store.lng}`;
    const canonicalId = canonicalByLocation.get(locationKey) ?? store.storeId;
    canonicalByLocation.set(locationKey, canonicalId);
    result.set(store.storeId, canonicalId);
  }

  return result;
}
