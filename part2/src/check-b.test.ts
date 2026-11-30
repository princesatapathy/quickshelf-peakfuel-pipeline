import { test } from "node:test";
import assert from "node:assert/strict";
import type { CitedRow, EntityVocabulary } from "./row-citation-registry.ts";
import type { JudgeFigure } from "./check-b.ts";
import { runCheckB1, runCheckB2 } from "./check-b.ts";

const VOCABULARY: EntityVocabulary = {
  stores: [
    { storeId: "S03", name: "Indiranagar", city: "Bengaluru", aliases: [{ id: "S07", name: "Indiranagar 100ft Rd" }] },
    { storeId: "S10", name: "Baner", city: "Pune", aliases: [] },
  ],
  keywords: [{ keyword: "matcha powder" }],
  days: ["2026-11-01", "2026-11-14"],
};

function numericRow(overrides: Partial<CitedRow> = {}): CitedRow {
  return {
    label: "owned visibility",
    display: "52.3%",
    metricKey: { metric: "owned_visibility", storeId: "S10", keyword: "matcha powder", day: "2026-11-05" },
    value: { kind: "number", value: 52.3 },
    entityFields: { storeId: "S10", city: "Pune", keyword: "matcha powder" },
    ...overrides,
  };
}

// --- B1: numeric match ---

test("B1 case 1: every answer-cited numeric figure within 10% of its judge counterpart passes", () => {
  const answerRow = numericRow();
  const judgeFigures: JudgeFigure[] = [{ metricKey: answerRow.metricKey, value: { kind: "number", value: 53.5 } }];
  const result = runCheckB1([answerRow], judgeFigures);
  assert.equal(result.passed, true);
});

test("B1 case 2: a judge counterpart differing by more than 10% fails with both values recorded", () => {
  const answerRow = numericRow();
  const judgeFigures: JudgeFigure[] = [{ metricKey: answerRow.metricKey, value: { kind: "number", value: 80 } }];
  const result = runCheckB1([answerRow], judgeFigures);
  assert.equal(result.passed, false);
  assert.equal(result.mismatches[0]?.answerValue.kind, "number");
  assert.equal(result.mismatches[0]?.judgeValue?.kind, "number");
});

test("B1 case 3: a judge figure with no corresponding answer-cited metricKey is ignored", () => {
  const answerRow = numericRow();
  const unrelatedJudgeFigure: JudgeFigure = {
    metricKey: { metric: "price", storeId: "S01", keyword: "protein bar", day: "2026-11-05" },
    value: { kind: "number", value: 85 },
  };
  const matchingJudgeFigure: JudgeFigure = { metricKey: answerRow.metricKey, value: { kind: "number", value: 52.3 } };
  const result = runCheckB1([answerRow], [unrelatedJudgeFigure, matchingJudgeFigure]);
  assert.equal(result.passed, true);
});

test("B1 case 4: an answer-cited numeric figure with no matching judge figure at all fails", () => {
  const answerRow = numericRow();
  const result = runCheckB1([answerRow], []);
  assert.equal(result.passed, false);
  assert.equal(result.mismatches[0]?.judgeValue, null);
});

test("B1 case 5: a matching categorical value passes with no tolerance math attempted", () => {
  const answerRow = numericRow({ label: "in stock", value: { kind: "categorical", value: true } });
  const judgeFigures: JudgeFigure[] = [{ metricKey: answerRow.metricKey, value: { kind: "categorical", value: true } }];
  const result = runCheckB1([answerRow], judgeFigures);
  assert.equal(result.passed, true);
});

test("B1 case 6: a differing categorical value fails, exact-match, never tolerance-banded", () => {
  const answerRow = numericRow({ label: "in stock", value: { kind: "categorical", value: true } });
  const judgeFigures: JudgeFigure[] = [{ metricKey: answerRow.metricKey, value: { kind: "categorical", value: false } }];
  const result = runCheckB1([answerRow], judgeFigures);
  assert.equal(result.passed, false);
});

test("B1 case 7: answer value exactly 0 matched against judge 0 passes via exact equality", () => {
  const answerRow = numericRow({ value: { kind: "number", value: 0 } });
  const judgeFigures: JudgeFigure[] = [{ metricKey: answerRow.metricKey, value: { kind: "number", value: 0 } }];
  const result = runCheckB1([answerRow], judgeFigures);
  assert.equal(result.passed, true);
});

test("B1 case 8: a not_measured answer value never matches a judge's real 0", () => {
  const answerRow = numericRow({ value: { kind: "not_measured" } });
  const judgeFigures: JudgeFigure[] = [{ metricKey: answerRow.metricKey, value: { kind: "number", value: 0 } }];
  const result = runCheckB1([answerRow], judgeFigures);
  assert.equal(result.passed, false);
});

// --- B2: entity-attachment ---

test("B2 case 1: judge's declared entities matching every cited row's entity fields passes", () => {
  const answerRow = numericRow();
  const result = runCheckB2([answerRow], { storeIds: ["S10"], cities: ["Pune"], keywords: ["matcha powder"] }, VOCABULARY);
  assert.equal(result.passed, true);
});

test("B2 case 2: judge declaring a different city than the cited row's actual city fails, naming the mismatch", () => {
  const answerRow = numericRow();
  const result = runCheckB2([answerRow], { cities: ["Bengaluru"] }, VOCABULARY);
  assert.equal(result.passed, false);
  assert.ok(result.mismatches.length > 0);
});

test("B2 case 3: judge declaring no particular entity passes vacuously", () => {
  const answerRow = numericRow();
  const result = runCheckB2([answerRow], {}, VOCABULARY);
  assert.equal(result.passed, true);
});

test("B2 case 4: judge declaring an entity but the answer citing no rows at all passes vacuously", () => {
  const result = runCheckB2([], { cities: ["Bengaluru"] }, VOCABULARY);
  assert.equal(result.passed, true);
});

test("regression: a judge declaring the alias id (S07) agrees with an answer citing rows under the canonical id (S03)", () => {
  const answerRow = numericRow({ entityFields: { storeId: "S03", city: "Bengaluru", keyword: "matcha powder" } });
  const result = runCheckB2([answerRow], { storeIds: ["S07"] }, VOCABULARY);
  assert.equal(result.passed, true);
});

test("regression: a judge declaring two stores (a comparative question) is not a mismatch against two differently-cited rows", () => {
  const rowA = numericRow({ entityFields: { storeId: "S03", city: "Bengaluru", keyword: "matcha powder" } });
  const rowB = numericRow({ entityFields: { storeId: "S10", city: "Pune", keyword: "matcha powder" } });
  const result = runCheckB2([rowA, rowB], { storeIds: ["S03", "S10"] }, VOCABULARY);
  assert.equal(result.passed, true);
});
