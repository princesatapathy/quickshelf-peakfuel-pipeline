import type { AttributionVerdict } from "./drop-attribution.ts";

export type TrendDirection = "up" | "down" | "flat" | "insufficient_data";

export interface OverallTrend {
  direction: TrendDirection;
}

export interface Headline {
  direction: TrendDirection;
  cause: AttributionVerdict | null;
}

// The one sentence BACKGROUND.md asks for ("one clear message beats ten charts"). Never
// claims a trend when confidence was too low to measure one, and never invents a cause for
// a down day that drop-attribution.ts itself couldn't explain.
export function pickHeadline(overall: OverallTrend, topCause: AttributionVerdict | null): Headline {
  if (overall.direction === "insufficient_data") {
    return { direction: "insufficient_data", cause: null };
  }
  if (overall.direction === "down") {
    return { direction: "down", cause: topCause ?? "unclear" };
  }
  return { direction: overall.direction, cause: null };
}
