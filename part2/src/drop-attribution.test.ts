import { test } from "node:test";
import assert from "node:assert/strict";
import { attributeDropCause, type DropAttributionInput } from "./drop-attribution.ts";

function input(overrides: Partial<DropAttributionInput>): DropAttributionInput {
  return {
    measured: true,
    ownStockout: false,
    competitorOnsetOngoing: false,
    rentedShareDroppedWhileOwnedSteady: false,
    ...overrides,
  };
}

test("an unmeasured cell is not_measured, checked before anything else", () => {
  const result = attributeDropCause(input({ measured: false, ownStockout: true, competitorOnsetOngoing: true }));
  assert.equal(result.cause, "not_measured");
});

test("own stockout wins even over an active competitor onset", () => {
  const result = attributeDropCause(input({ ownStockout: true, competitorOnsetOngoing: true, competitorBrand: "Brawn" }));
  assert.equal(result.cause, "stock");
});

test("no stockout, ongoing competitor onset names the brand", () => {
  const result = attributeDropCause(input({ competitorOnsetOngoing: true, competitorBrand: "Brawn" }));
  assert.equal(result.cause, "competitor");
  assert.equal(result.brand, "Brawn");
});

test("no stockout, no ongoing onset, rented share dropped while owned held steady is ads", () => {
  const result = attributeDropCause(input({ rentedShareDroppedWhileOwnedSteady: true }));
  assert.equal(result.cause, "ads");
});

test("a real measured drop with none of the above is unclear", () => {
  const result = attributeDropCause(input({}));
  assert.equal(result.cause, "unclear");
});
