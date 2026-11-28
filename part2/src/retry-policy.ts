import type { ClassifiedOutcome } from "./failure-classifier.ts";

export const RETRY_ATTEMPT_CAP = 3;

export function shouldRetry(outcome: ClassifiedOutcome, attemptsSoFar: number): boolean {
  return outcome === "retry" && attemptsSoFar < RETRY_ATTEMPT_CAP;
}
