const HOURS_PER_DAY = 24;
const CONFIDENCE_DECAY_PER_HOUR = 2;
const NOT_YET_MEASURED_LABEL = "not yet measured";

export interface DayKeyedRow<TValue> {
  day: string;
  data: TValue;
}

export interface PageDisplay<TValue> {
  value: TValue | null;
  label: string;
  confidence: number;
  sourceDay: string | null;
}

export interface CellConfidenceSummary {
  confidence: number;
  mixed: boolean;
}

function daysBetween(displayDay: string, sourceDay: string): number {
  const millisecondsPerDay = 1000 * 60 * 60 * 24;
  return Math.round((Date.parse(displayDay) - Date.parse(sourceDay)) / millisecondsPerDay);
}

function notYetMeasured<TValue>(): PageDisplay<TValue> {
  return { value: null, label: NOT_YET_MEASURED_LABEL, confidence: 0, sourceDay: null };
}

function mostRecentPriorRow<TValue>(
  displayDay: string,
  priorSuccessfulRows: DayKeyedRow<TValue>[],
): DayKeyedRow<TValue> | undefined {
  return priorSuccessfulRows
    .filter((row) => row.day < displayDay)
    .sort((a, b) => (a.day < b.day ? 1 : -1))[0];
}

export function resolvePageDisplay<TValue>(
  displayDay: string,
  freshRow: DayKeyedRow<TValue> | null,
  priorSuccessfulRows: DayKeyedRow<TValue>[],
): PageDisplay<TValue> {
  if (freshRow !== null) {
    return { value: freshRow.data, label: "Live", confidence: 100, sourceDay: displayDay };
  }

  const priorRow = mostRecentPriorRow(displayDay, priorSuccessfulRows);
  if (priorRow === undefined) {
    return notYetMeasured();
  }

  // Staleness is derived only from the two rows' `day` keys -- never from any wall-clock
  // field -- because the mock's whole backfill completes in one run, making wall-clock
  // gaps between any two days meaningless (decision.md §11's fix).
  const hoursStale = HOURS_PER_DAY * daysBetween(displayDay, priorRow.day);
  const confidence = Math.max(0, 100 - CONFIDENCE_DECAY_PER_HOUR * hoursStale);
  if (confidence === 0) {
    return notYetMeasured();
  }

  return { value: priorRow.data, label: priorRow.day, confidence, sourceDay: priorRow.day };
}

export function summarizeCellConfidence<TValue>(pageResults: PageDisplay<TValue>[]): CellConfidenceSummary {
  const confidence = Math.min(...pageResults.map((page) => page.confidence));
  const mixed = !pageResults.every((page) => page.confidence === pageResults[0].confidence);
  return { confidence, mixed };
}
