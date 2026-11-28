import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSponsoredBrandShare, findCompetitorOnset } from "./competitor-onset.ts";

test("computeSponsoredBrandShare: mixed sponsored brands gives the brand's correct share", () => {
  const share = computeSponsoredBrandShare([{ brand: "Brawn" }, { brand: "Peakfuel" }, { brand: "Brawn" }, { brand: "Nutrova" }], "Brawn");
  assert.equal(share, 0.5);
});

test("computeSponsoredBrandShare: brand holds none of the sponsored slots is a measured zero", () => {
  const share = computeSponsoredBrandShare([{ brand: "Brawn" }, { brand: "Nutrova" }], "Peakfuel");
  assert.equal(share, 0);
});

test("computeSponsoredBrandShare: no sponsored items at all is null, not zero -- nothing to compute a share of", () => {
  const share = computeSponsoredBrandShare([], "Peakfuel");
  assert.equal(share, null);
});

test("findCompetitorOnset: no anomaly anywhere in the series is null", () => {
  const dailyShares = [0.1, 0.12, 0.09, 0.11, 0.1].map((share, i) => ({ day: `d${i}`, share }));
  assert.equal(findCompetitorOnset(dailyShares, "Brawn"), null);
});

test("findCompetitorOnset: a single blip that reverts is found but not currently ongoing", () => {
  // Noise amplitude matches the real pre-push baseline measured live (0-0.43), not a
  // near-flat series -- a too-tight baseline makes isCompositionAnomalous's z-score brittle
  // to any small wobble, which isn't what this case is testing.
  const dailyShares = [0.1, 0.4, 0, 0.3, 0.15, 1.0, 0.2, 0.25].map((share, i) => ({ day: `d${i}`, share }));
  const result = findCompetitorOnset(dailyShares, "Brawn");
  assert.ok(result !== null);
  assert.equal(result!.onsetDay, "d5");
  assert.equal(result!.currentlyOngoing, false);
});

test("findCompetitorOnset: sustained takeover stays ongoing even once the rolling check itself goes quiet -- real measured Brawn-push numbers (regression guard for the dilution bug)", () => {
  const realShares = [0.143, 0.429, 0, 0.286, 0.125, 0.214, 0.3, 0.286, 0.083, 0.1, 1, 1, 1, 1];
  const days = ["11-01", "11-02", "11-03", "11-04", "11-05", "11-06", "11-07", "11-08", "11-09", "11-10", "11-11", "11-12", "11-13", "11-14"];
  const dailyShares = realShares.map((share, i) => ({ day: days[i], share }));
  const result = findCompetitorOnset(dailyShares, "Brawn");
  assert.ok(result !== null);
  assert.equal(result!.onsetDay, "11-11");
  assert.equal(result!.currentlyOngoing, true);
});

test("findCompetitorOnset: an anomalous-looking first day with no prior baseline is not flagged", () => {
  const dailyShares = [{ day: "d0", share: 0.9 }, { day: "d1", share: 0.1 }, { day: "d2", share: 0.11 }, { day: "d3", share: 0.09 }];
  assert.equal(findCompetitorOnset(dailyShares, "Brawn"), null);
});

test("findCompetitorOnset: empty series is null", () => {
  assert.equal(findCompetitorOnset([], "Brawn"), null);
});

test("findCompetitorOnset: a flag off only a 1-2 sample history is noise, not a real onset", () => {
  const dailyShares = [{ day: "d0", share: 0.1 }, { day: "d1", share: 0.6 }, { day: "d2", share: 0.1 }, { day: "d3", share: 0.1 }];
  assert.equal(findCompetitorOnset(dailyShares, "Brawn"), null);
});
