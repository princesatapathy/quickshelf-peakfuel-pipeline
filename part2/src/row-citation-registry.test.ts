import { test } from "node:test";
import assert from "node:assert/strict";
import { createCitationRegistry } from "./row-citation-registry.ts";
import type { CitedRow } from "./row-citation-registry.ts";

const SAMPLE_ROW: CitedRow = {
  label: "owned visibility",
  display: "52.3%",
  metricKey: { metric: "owned_visibility", storeId: "S01", keyword: "protein bar", day: "2026-11-05" },
  value: { kind: "number", value: 52.3 },
  entityFields: { storeId: "S01", city: "Bengaluru", keyword: "protein bar" },
};

test("mint() returns sequential ids across repeated calls on one registry instance", () => {
  const registry = createCitationRegistry();
  assert.equal(registry.mint(SAMPLE_ROW), "r_1");
  assert.equal(registry.mint(SAMPLE_ROW), "r_2");
  assert.equal(registry.mint(SAMPLE_ROW), "r_3");
});

test("resolve() returns the exact CitedRow that was minted for a given id", () => {
  const registry = createCitationRegistry();
  const token = registry.mint(SAMPLE_ROW);
  assert.deepEqual(registry.resolve(token), SAMPLE_ROW);
});

test("resolve() returns undefined for an id never minted on this instance", () => {
  const registry = createCitationRegistry();
  registry.mint(SAMPLE_ROW);
  assert.equal(registry.resolve("r_99"), undefined);
});

test("two separate registries mint independently, each starting back at r_1", () => {
  const first = createCitationRegistry();
  const second = createCitationRegistry();
  assert.equal(first.mint(SAMPLE_ROW), "r_1");
  assert.equal(second.mint(SAMPLE_ROW), "r_1");
});
