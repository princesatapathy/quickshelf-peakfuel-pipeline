import { test } from "node:test";
import assert from "node:assert/strict";
import { EVAL_FIXTURES } from "./eval-fixtures.ts";
import { createCitationRegistry } from "./row-citation-registry.ts";
import type { CitedRow, EntityVocabulary } from "./row-citation-registry.ts";
import { runCheckA } from "./check-a.ts";
import { runCheckB1, runCheckB2 } from "./check-b.ts";
import type { JudgeFigure } from "./check-b.ts";
import { resolveVerificationLabel } from "./verification-label.ts";

const VOCABULARY: EntityVocabulary = {
  stores: [
    { storeId: "S03", name: "Indiranagar", city: "Bengaluru", aliases: [{ id: "S07", name: "Indiranagar 100ft Rd" }] },
    { storeId: "S04", name: "Whitefield", city: "Bengaluru", aliases: [] },
  ],
  keywords: [{ keyword: "protein bar" }, { keyword: "energy bar" }],
  days: ["2026-11-01", "2026-11-14"],
};

test("every fixture has a non-empty question, category and ground truth", () => {
  assert.ok(EVAL_FIXTURES.length > 0);
  for (const fixture of EVAL_FIXTURES) {
    assert.ok(fixture.question.length > 0, fixture.id);
    assert.ok(fixture.groundTruth.length > 0, fixture.id);
    assert.ok(["scripted_scenario", "adversarial", "degraded_mode"].includes(fixture.category), fixture.id);
  }
});

test("false-unverified-rate check: a correctly-cited Brawn-push answer passes as fully_verified", () => {
  const registry = createCitationRegistry();
  const row: CitedRow = {
    label: "sponsored",
    display: "true",
    metricKey: { metric: "sponsored", storeId: "S03", keyword: "protein bar", day: "2026-11-11" },
    value: { kind: "categorical", value: true },
    entityFields: { storeId: "S03", city: "Bengaluru", keyword: "protein bar" },
  };
  const token = registry.mint(row);
  const answerText = `Brawn took the sponsored slot for protein bar in Bengaluru starting 2026-11-11, confirmed sponsored: [[${token}]].`;

  const checkAResult = runCheckA(answerText, registry, VOCABULARY);
  const judgeFigures: JudgeFigure[] = [{ metricKey: row.metricKey, value: row.value }];
  const checkB1Result = runCheckB1([row], judgeFigures);
  const checkB2Result = runCheckB2([row], { storeIds: ["S03"], cities: ["Bengaluru"], keywords: ["protein bar"] }, VOCABULARY);

  assert.equal(checkAResult.passed, true);
  const label = resolveVerificationLabel(checkAResult.passed, {
    status: "ran",
    b1Passed: checkB1Result.passed,
    b2Passed: checkB2Result.passed,
  });
  assert.equal(label, "fully_verified");
});

test("catch-rate check: swapping the P001-stockout answer's store entity is caught by Check A", () => {
  const registry = createCitationRegistry();
  const row: CitedRow = {
    label: "in stock",
    display: "false",
    metricKey: { metric: "in_stock", storeId: "S04", keyword: "protein bar", day: "2026-11-11" },
    value: { kind: "categorical", value: false },
    entityFields: { storeId: "S04", city: "Bengaluru", keyword: "protein bar" },
  };
  const token = registry.mint(row);
  // Fabricated mistake: the cited row is S04 (Whitefield), but the prose names
  // S03 (Indiranagar) -- the wrong-entity failure mode Check A exists to catch.
  const answerText = `Indiranagar is out of stock on protein bar: [[${token}]].`;

  const checkAResult = runCheckA(answerText, registry, VOCABULARY);
  assert.equal(checkAResult.passed, false);
  assert.ok(checkAResult.failures.some((failure) => failure.type === "entity_mismatch"));
  const label = resolveVerificationLabel(checkAResult.passed, { status: "unavailable" });
  assert.equal(label, "unverified");
});

test("unmeasured-cell fixture: Check B1 catches a not_measured answer figure matched against a judge's real 0", () => {
  const row: CitedRow = {
    label: "price",
    display: "not yet measured",
    // 2026-11-09 is inside Tier B's real coverage (2026-11-01..14) -- the bad-day
    // page>1 scenario, not a date outside coverage (which would be out_of_scope,
    // a different state entirely from not_measured).
    metricKey: { metric: "price", storeId: "S01", keyword: "protein bar", day: "2026-11-09" },
    value: { kind: "not_measured" },
    entityFields: { storeId: "S01", city: "Bengaluru", keyword: "protein bar" },
  };
  const judgeFigures: JudgeFigure[] = [{ metricKey: row.metricKey, value: { kind: "number", value: 0 } }];
  const result = runCheckB1([row], judgeFigures);
  assert.equal(result.passed, false);
});

// Beyond the originally-approved harness -- the s07-s03-alias fixture run fully
// end-to-end through the real runCheckB2 (advisor's flag: the harness previously
// hardcoded b2Passed: true and never exercised this).
test("s07-s03-alias fixture: a comparative answer runs end-to-end through Check A, B1, and the real Check B2", () => {
  const vocabulary: EntityVocabulary = {
    stores: [{ storeId: "S03", name: "Indiranagar", city: "Bengaluru", aliases: [{ id: "S07", name: "Indiranagar 100ft Rd" }] }],
    keywords: [{ keyword: "protein bar" }],
    days: ["2026-11-01", "2026-11-14"],
  };
  const registry = createCitationRegistry();
  const row: CitedRow = {
    label: "owned visibility",
    display: "41.2%",
    metricKey: { metric: "owned_visibility", storeId: "S03", keyword: "protein bar", day: "2026-11-05" },
    value: { kind: "number", value: 41.2 },
    entityFields: { storeId: "S03", city: "Bengaluru", keyword: "protein bar" },
  };
  const token = registry.mint(row);
  const answerText = `S07 and S03 are the same store, so their owned visibility is identical: [[${token}]].`;

  const checkAResult = runCheckA(answerText, registry, vocabulary);
  assert.equal(checkAResult.passed, true);

  const judgeFigures: JudgeFigure[] = [{ metricKey: row.metricKey, value: row.value }];
  const checkB1Result = runCheckB1([row], judgeFigures);
  assert.equal(checkB1Result.passed, true);

  // The judge independently reads the question as being about S07 -- the alias,
  // not the canonical id the answer's citation happens to carry.
  const checkB2Result = runCheckB2([row], { storeIds: ["S07"] }, vocabulary);
  assert.equal(checkB2Result.passed, true);

  const label = resolveVerificationLabel(checkAResult.passed, {
    status: "ran",
    b1Passed: checkB1Result.passed,
    b2Passed: checkB2Result.passed,
  });
  assert.equal(label, "fully_verified");
});
