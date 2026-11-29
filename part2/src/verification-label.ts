// Labels adopted verbatim from the architecture proposal's own wording (open item
// 2 in askbox-architecture-proposal.md), pending the user's final confirmation of
// the wording itself.
export type VerificationLabel = "fully_verified" | "mechanically_verified_only" | "unverified";

export type CheckBOutcome =
  | { status: "ran"; b1Passed: boolean; b2Passed: boolean }
  | { status: "unavailable" };

export function resolveVerificationLabel(checkAPassed: boolean, checkB: CheckBOutcome): VerificationLabel {
  // Check A failing is dominant -- a fabrication/entity-mismatch in the text itself
  // is never rescued by an unrelated judge agreement.
  if (!checkAPassed) return "unverified";
  if (checkB.status === "unavailable") return "mechanically_verified_only";
  if (checkB.b1Passed && checkB.b2Passed) return "fully_verified";
  return "unverified";
}
