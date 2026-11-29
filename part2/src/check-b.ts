import type { CitedRow, CitedValue, EntityVocabulary, MetricKey } from "./row-citation-registry.ts";
import { canonicalizeStoreId, setsEqual } from "./row-citation-registry.ts";

export interface JudgeFigure {
  metricKey: MetricKey;
  value: CitedValue;
}

export interface B1Mismatch {
  metricKey: MetricKey;
  answerValue: CitedValue;
  judgeValue: CitedValue | null; // null = no judge figure at all for this key
}

export interface CheckB1Result {
  passed: boolean;
  mismatches: B1Mismatch[];
}

const DEFAULT_TOLERANCE_RATIO = 0.1;

function metricKeyEquals(a: MetricKey, b: MetricKey): boolean {
  return (
    a.metric === b.metric &&
    a.storeId === b.storeId &&
    a.city === b.city &&
    a.keyword === b.keyword &&
    a.day === b.day &&
    a.channel === b.channel &&
    JSON.stringify(a.dayRange ?? null) === JSON.stringify(b.dayRange ?? null)
  );
}

function findJudgeFigure(metricKey: MetricKey, judgeFigures: JudgeFigure[]): JudgeFigure | undefined {
  return judgeFigures.find((figure) => metricKeyEquals(figure.metricKey, metricKey));
}

// `not_measured` never matches a real `number`/`categorical` judge value, even `0`
// -- collapsing "not yet measured" into "measured as zero" is exactly the bug the
// whole `CitedValue` design exists to prevent.
function valuesMatch(answerValue: CitedValue, judgeValue: CitedValue, toleranceRatio: number): boolean {
  if (answerValue.kind === "not_measured" || judgeValue.kind === "not_measured") {
    return answerValue.kind === "not_measured" && judgeValue.kind === "not_measured";
  }
  if (answerValue.kind === "categorical" || judgeValue.kind === "categorical") {
    return (
      answerValue.kind === "categorical" && judgeValue.kind === "categorical" && answerValue.value === judgeValue.value
    );
  }
  // Both numeric from here. Zero falls back to exact equality -- relative tolerance
  // is undefined at zero, and this is the "measured-zero-vs-measured-zero" case.
  if (answerValue.value === 0) {
    return judgeValue.value === 0;
  }
  const relativeDifference = Math.abs(answerValue.value - judgeValue.value) / Math.abs(answerValue.value);
  return relativeDifference <= toleranceRatio;
}

// One-directional: every figure the answer cites must have a matching judge figure.
// A judge figure the answer never cited is simply ignored, not flagged.
export function runCheckB1(
  answerCitedRows: CitedRow[],
  judgeFigures: JudgeFigure[],
  toleranceRatio: number = DEFAULT_TOLERANCE_RATIO,
): CheckB1Result {
  const mismatches: B1Mismatch[] = [];
  for (const row of answerCitedRows) {
    const judgeFigure = findJudgeFigure(row.metricKey, judgeFigures);
    if (judgeFigure === undefined) {
      mismatches.push({ metricKey: row.metricKey, answerValue: row.value, judgeValue: null });
      continue;
    }
    if (!valuesMatch(row.value, judgeFigure.value, toleranceRatio)) {
      mismatches.push({ metricKey: row.metricKey, answerValue: row.value, judgeValue: judgeFigure.value });
    }
  }
  return { passed: mismatches.length === 0, mismatches };
}

// Arrays, not single fields -- a comparative question ("compare S07 and S03",
// "Pune vs Bengaluru") names more than one entity of the same type, and a
// judge declaring only one of two correct entities is not itself a mismatch.
export interface DeclaredEntities {
  storeIds?: string[];
  cities?: string[];
  keywords?: string[];
}

export interface CheckB2Result {
  passed: boolean;
  mismatches: string[];
}

// The judge's own independent read of what the question concerns, compared
// against the entity fields on the rows the answer actually cited -- same
// alias-aware, per-type set-equality comparison as Check A's entity scan, just
// over the whole answer's citations rather than claim-by-claim. Declared store
// ids are canonicalized through the vocabulary's aliases first, so a judge
// naming "S07" and an answer citing rows under "S03" agree, not mismatch.
export function runCheckB2(
  answerCitedRows: CitedRow[],
  judgeDeclaredEntities: DeclaredEntities,
  vocabulary: EntityVocabulary,
): CheckB2Result {
  // An answer with no cited rows at all (e.g. "not enough data") has nothing for
  // the judge's declared entities to contradict -- vacuous pass, same as Check A's
  // "no cited rows in this claim" case.
  if (answerCitedRows.length === 0) {
    return { passed: true, mismatches: [] };
  }

  const mismatches: string[] = [];

  if (judgeDeclaredEntities.storeIds !== undefined && judgeDeclaredEntities.storeIds.length > 0) {
    const declared = new Set(judgeDeclaredEntities.storeIds.map((id) => canonicalizeStoreId(id, vocabulary)));
    const cited = new Set(
      answerCitedRows.map((row) => row.entityFields.storeId).filter((id): id is string => id !== undefined),
    );
    if (!setsEqual(declared, cited)) {
      mismatches.push(`stores: judge declared ${[...declared]}, answer cited ${[...cited]}`);
    }
  }

  if (judgeDeclaredEntities.cities !== undefined && judgeDeclaredEntities.cities.length > 0) {
    const declared = new Set(judgeDeclaredEntities.cities);
    const cited = new Set(
      answerCitedRows.map((row) => row.entityFields.city).filter((city): city is string => city !== undefined),
    );
    if (!setsEqual(declared, cited)) {
      mismatches.push(`cities: judge declared ${[...declared]}, answer cited ${[...cited]}`);
    }
  }

  if (judgeDeclaredEntities.keywords !== undefined && judgeDeclaredEntities.keywords.length > 0) {
    const declared = new Set(judgeDeclaredEntities.keywords);
    const cited = new Set(
      answerCitedRows.map((row) => row.entityFields.keyword).filter((keyword): keyword is string => keyword !== undefined),
    );
    if (!setsEqual(declared, cited)) {
      mismatches.push(`keywords: judge declared ${[...declared]}, answer cited ${[...cited]}`);
    }
  }

  return { passed: mismatches.length === 0, mismatches };
}
