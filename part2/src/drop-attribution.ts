export type Cause = "stock" | "competitor" | "ads" | "unclear";
export type AttributionVerdict = Cause | "not_measured";

export interface DropAttributionInput {
  measured: boolean;
  ownStockout: boolean;
  competitorOnsetOngoing: boolean;
  competitorBrand?: string;
  rentedShareDroppedWhileOwnedSteady: boolean;
}

export interface DropAttributionResult {
  cause: AttributionVerdict;
  brand?: string;
}

// Ordered per BACKGROUND.md: "when sales or visibility drop, check stock before blaming
// competition." not_measured is checked first -- a cell that wasn't really measured can't
// be attributed any cause, and that must never be conflated with "unclear" (BACKGROUND.md:28).
export function attributeDropCause(input: DropAttributionInput): DropAttributionResult {
  if (!input.measured) return { cause: "not_measured" };
  if (input.ownStockout) return { cause: "stock" };
  if (input.competitorOnsetOngoing) return { cause: "competitor", brand: input.competitorBrand };
  if (input.rentedShareDroppedWhileOwnedSteady) return { cause: "ads" };
  return { cause: "unclear" };
}
