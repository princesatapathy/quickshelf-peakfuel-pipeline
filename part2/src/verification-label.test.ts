import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveVerificationLabel } from "./verification-label.ts";
import { createCitationRegistry } from "./row-citation-registry.ts";
import { runCheckA } from "./check-a.ts";

const EMPTY_VOCABULARY = { stores: [], keywords: [], days: [] };

test("case 1: Check A passes, Check B ran and both B1/B2 pass -> fully_verified", () => {
  const label = resolveVerificationLabel(true, { status: "ran", b1Passed: true, b2Passed: true });
  assert.equal(label, "fully_verified");
});

test("case 2: Check A passes, Check B unavailable -> mechanically_verified_only", () => {
  const label = resolveVerificationLabel(true, { status: "unavailable" });
  assert.equal(label, "mechanically_verified_only");
});

test("case 3: Check A fails -> unverified, even when Check B itself would have passed", () => {
  const label = resolveVerificationLabel(false, { status: "ran", b1Passed: true, b2Passed: true });
  assert.equal(label, "unverified");
});

test("case 4: Check A passes, Check B ran, B1 fails -> unverified", () => {
  const label = resolveVerificationLabel(true, { status: "ran", b1Passed: false, b2Passed: true });
  assert.equal(label, "unverified");
});

test("case 5: Check A passes, Check B ran, B2 fails -> unverified", () => {
  const label = resolveVerificationLabel(true, { status: "ran", b1Passed: true, b2Passed: false });
  assert.equal(label, "unverified");
});

test("case 6 (pinning, open question -- not an endorsed decision): a zero-citation answer currently resolves to fully_verified", () => {
  const registry = createCitationRegistry();
  const checkAResult = runCheckA("I don't have enough data to answer that.", registry, EMPTY_VOCABULARY);
  assert.equal(checkAResult.passed, true);
  const label = resolveVerificationLabel(checkAResult.passed, { status: "ran", b1Passed: true, b2Passed: true });
  assert.equal(label, "fully_verified");
});
