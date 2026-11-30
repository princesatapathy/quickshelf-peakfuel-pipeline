import { test } from "node:test";
import assert from "node:assert/strict";
import { createCitationRegistry } from "./row-citation-registry.ts";
import type { CitedRow, EntityVocabulary } from "./row-citation-registry.ts";
import { runCheckA } from "./check-a.ts";

const VOCABULARY: EntityVocabulary = {
  stores: [
    { storeId: "S01", name: "Koramangala", city: "Bengaluru", aliases: [] },
    { storeId: "S03", name: "Indiranagar", city: "Bengaluru", aliases: [{ id: "S07", name: "Indiranagar 100ft Rd" }] },
    { storeId: "S10", name: "Baner", city: "Pune", aliases: [] },
    // Synthetic pair, unrelated to any real QuickShelf store -- purely to
    // exercise longest-match-first: "Market Street" is a substring of
    // "Market Street Extension."
    { storeId: "S20", name: "Market Street", city: "Bengaluru", aliases: [] },
    { storeId: "S21", name: "Market Street Extension", city: "Bengaluru", aliases: [] },
  ],
  keywords: [{ keyword: "protein bar" }, { keyword: "matcha powder" }],
  days: ["2026-11-01", "2026-11-14"],
};

function ownedVisibilityRow(overrides: Partial<CitedRow> = {}): CitedRow {
  return {
    label: "owned visibility",
    display: "52.3%",
    metricKey: { metric: "owned_visibility", storeId: "S10", keyword: "matcha powder", day: "2026-11-05" },
    value: { kind: "number", value: 52.3 },
    entityFields: { storeId: "S10", city: "Pune", keyword: "matcha powder" },
    ...overrides,
  };
}

test("case 1: all tokens resolve, no bare numbers, no entity names -> passed true", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow());
  const result = runCheckA(`Visibility was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
  assert.deepEqual(result.failures, []);
  assert.equal(result.renderedText, "Visibility was owned visibility: 52.3%.");
});

test("case 2: an unresolved token fails with unresolved_citation", () => {
  const registry = createCitationRegistry();
  const result = runCheckA("Visibility was [[r_99]].", registry, VOCABULARY);
  assert.equal(result.passed, false);
  assert.ok(result.failures.some((failure) => failure.type === "unresolved_citation"));
});

test("case 3: a bare number outside any token fails with bare_number_fabrication", () => {
  const registry = createCitationRegistry();
  const result = runCheckA("Visibility dropped 30% in Bengaluru.", registry, VOCABULARY);
  assert.equal(result.passed, false);
  assert.ok(result.failures.some((failure) => failure.type === "bare_number_fabrication"));
});

test("case 4: the allow-list exempts store ids and ISO dates from the bare-number rule", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow());
  const result = runCheckA(`S10 on 2026-11-05 was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("case 4b: the allow-list exempts position/page numbers too", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow());
  const result = runCheckA(`At position 3, visibility was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("case 5: a claim naming the correct city for its cited row passes", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow());
  const result = runCheckA(`Pune was at [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("case 6: the proposal's worked example -- wrong city for the cited row fails with entity_mismatch", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(
    ownedVisibilityRow({ entityFields: { storeId: "S01", city: "Bengaluru", keyword: "protein bar" } }),
  );
  const result = runCheckA(`Pune was at [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, false);
  assert.ok(result.failures.some((failure) => failure.type === "entity_mismatch"));
});

test("case 7: a correct comparative claim citing two different-city rows passes under set equality", () => {
  const registry = createCitationRegistry();
  const puneToken = registry.mint(ownedVisibilityRow());
  const bengaluruToken = registry.mint(
    ownedVisibilityRow({ entityFields: { storeId: "S01", city: "Bengaluru", keyword: "protein bar" } }),
  );
  const result = runCheckA(`Pune [[${puneToken}]] beat Bengaluru [[${bengaluruToken}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("case 8: longest-match-first does not partially match a shorter unrelated store name", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(
    ownedVisibilityRow({ entityFields: { storeId: "S21", city: "Bengaluru", keyword: "protein bar" } }),
  );
  // "Market Street Extension" (S21) contains "Market Street" (S20) as a
  // substring -- longest-match-first must resolve this to S21 only, never
  // also register S20.
  const result = runCheckA(`Market Street Extension was at [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("case 9: an alias name resolves to its canonical store and is not a mismatch", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(
    ownedVisibilityRow({ entityFields: { storeId: "S03", city: "Bengaluru", keyword: "protein bar" } }),
  );
  const result = runCheckA(`S07 was at [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("case 10: an unrecognized store name is neither matched nor flagged", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow());
  const result = runCheckA(`S99 was at [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("case 11: rendering replaces a token with its exact label and display, byte-for-byte", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow({ label: "price", display: "Rs 85" }));
  const result = runCheckA(`The price was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.renderedText, "The price was price: Rs 85.");
});

test("case 12: a claim correctly naming the cited field's actual label passes", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow({ label: "owned visibility" }));
  const result = runCheckA(`Owned visibility was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("case 13: citing the right row but naming the wrong field's label fails with metric_label_mismatch", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow({ label: "owned visibility" }));
  const result = runCheckA(`Rented visibility was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, false);
  assert.ok(result.failures.some((failure) => failure.type === "metric_label_mismatch"));
});

test("case 14: the metric-label check keys off each citation's own `label` field, never the rendered text", () => {
  // `display` deliberately contains a different label phrase than this row's own
  // `label` -- proves the check compares against `label` directly rather than
  // re-scanning whatever the rendered output (label + display) happens to say.
  const registry = createCitationRegistry();
  const token = registry.mint(
    ownedVisibilityRow({ label: "owned visibility", display: "rented visibility reading" }),
  );
  const result = runCheckA(`Owned visibility was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

// Beyond the originally-approved 14 cases -- regression guards for 3 real bugs
// advisor found before this was reported done, same precedent as rate-limiter.ts's
// 4th test (decision.md §20).

test("regression: 'cause' as a word-boundary match does not fire inside an unrelated word like 'because'", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(
    ownedVisibilityRow({ label: "owned visibility", entityFields: { storeId: "S01", city: "Bengaluru", keyword: "protein bar" } }),
  );
  // BACKGROUND.md's own "is it competitor, ads, or stock?" question shape --
  // "because" must not be mistaken for a mention of the "cause" field label.
  const result = runCheckA(`Visibility dropped because Brawn pushed [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("regression: 'sponsored visibility' and 'organic visibility' are recognized synonyms for rented/owned", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow({ label: "rented visibility" }));
  const result = runCheckA(`Sponsored visibility was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("regression: the bare-number allow-list covers product ids, plural/range positional forms, and 'top N'", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow());
  const result = runCheckA(
    `P001 was out of stock. It fell out of the top 8, dropping from positions 1-8 to pages 2-3: [[${token}]].`,
    registry,
    VOCABULARY,
  );
  assert.equal(result.passed, true);
});

// Found by the architect session checking knowledgebase.md directly: S07 has its
// own real name ("Indiranagar 100ft Rd"), not just a bare alias id -- these pin
// the alias-NAME path, not just the alias-id path case 9 already covers.

test("regression: a question using the alias's real name directly is answered correctly, not flagged as a mismatch", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(
    ownedVisibilityRow({ entityFields: { storeId: "S03", city: "Bengaluru", keyword: "protein bar" } }),
  );
  const result = runCheckA(`Indiranagar 100ft Rd was at [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("regression: longest-match-first resolves the alias's longer real name over the canonical store's shorter name", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(
    ownedVisibilityRow({ entityFields: { storeId: "S03", city: "Bengaluru", keyword: "protein bar" } }),
  );
  // "Indiranagar" (S03's own canonical name) is a literal substring of
  // "Indiranagar 100ft Rd" (S07's alias name). Both resolve to the same
  // canonical store, so the outcome is the same either way -- this pins that
  // the matching itself picks the longer alias name first, rather than
  // happening to pass only because the two names share a canonical id.
  const result = runCheckA(
    `Indiranagar 100ft Rd is doing well on protein bar, confirmed at [[${token}]].`,
    registry,
    VOCABULARY,
  );
  assert.equal(result.passed, true);
});

test("regression: an answer naming the alias's real name next to a correctly-cited canonical row passes through the alias map", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(
    ownedVisibilityRow({ entityFields: { storeId: "S03", city: "Bengaluru", keyword: "protein bar" } }),
  );
  const result = runCheckA(
    `Indiranagar 100ft Rd's protein bar visibility was [[${token}]], same store as S03.`,
    registry,
    VOCABULARY,
  );
  assert.equal(result.passed, true);
});

// Found on a live Groq call, not in any unit test fixture before this.

test("regression: a date written with a Unicode non-breaking hyphen (U+2011), not ASCII '-', is still protected from the bare-number rule", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow());
  const result = runCheckA(`On 2026‑11‑05, visibility was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});

test("regression: the metric-label check compares case-insensitively -- real tool output capitalizes labels, the vocabulary is lowercase", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(ownedVisibilityRow({ label: "Owned visibility" }));
  const result = runCheckA(`Owned visibility was [[${token}]].`, registry, VOCABULARY);
  assert.equal(result.passed, true);
});
