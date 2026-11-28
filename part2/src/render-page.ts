import type { PageViewModel, GroundLostRow } from "./page-view-model.ts";
import type { StubMetricValue } from "./metrics-stub.ts";
import { METRICS_ARE_STUB } from "./metrics-stub.ts";
import type { AttributionVerdict } from "./drop-attribution.ts";
import type { Headline } from "./headline.ts";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Never substitutes a bare number for a null value (BACKGROUND.md:28), and never renders a
// stub-sourced number the same way as real "Live" data -- a fabricated number shown
// indistinguishably from a measured one is the same failure mode, inverted.
function renderMetric(metric: StubMetricValue, unit = ""): string {
  if (metric.value === null) return `<span class="not-measured">not yet measured</span>`;
  if (METRICS_ARE_STUB) return `<span class="stub" title="placeholder -- pending the shared metric module">${metric.value}${unit}*</span>`;
  const confidenceClass = metric.confidence >= 100 ? "live" : metric.confidence > 0 ? "stale" : "not-measured";
  return `<span class="${confidenceClass}">${metric.value}${unit}</span>`;
}

function causeLabel(cause: AttributionVerdict, brand?: string): string {
  if (cause === "stock") return "stock";
  if (cause === "competitor") return brand ? `competitor (${brand})` : "competitor";
  if (cause === "ads") return "ads";
  if (cause === "not_measured") return "not measured";
  return "unclear";
}

// The direction itself comes from the stub trend -- stub-marked regardless of whether a
// real cause was found, so "down -- stock" can never read as a confirmed trend.
function renderSeriesHeadline(label: string, headline: Headline): string {
  const stubMark = METRICS_ARE_STUB ? "*" : "";
  if (headline.direction === "insufficient_data") return `${label}: not enough measured data yet to call a trend.`;
  if (headline.direction === "flat") return `${label}: held steady${stubMark}.`;
  const verb = headline.direction === "up" ? "up" : "down";
  if (headline.cause) return `${label}: ${verb}${stubMark} -- ${causeLabel(headline.cause)}.`;
  return `${label}: ${verb}${stubMark}.`;
}

// The pp delta is stub data; the [cause] tag is real (built from real stock/competitor
// signals) -- only the number itself needs the stub mark, not the attribution.
function renderGroundLostRow(row: GroundLostRow): string {
  const stubMark = METRICS_ARE_STUB ? "*" : "";
  return `<li>${escapeHtml(row.keyword)} @ ${escapeHtml(row.storeId)} (${escapeHtml(row.city)}): <span class="stub">${row.deltaSharePct}pp${stubMark}</span> <span class="cause">[${causeLabel(row.attribution.cause, row.attribution.brand)}]</span></li>`;
}

export function renderPage(viewModel: PageViewModel): string {
  const groundLostRows = viewModel.groundLost.map(renderGroundLostRow).join("\n");
  // This list is also stub-seeded fixture data (one deliberately-null candidate), separate
  // from the real `coverage` line above it -- worded to avoid reading as a second, conflicting
  // coverage claim.
  const notMeasuredRows = viewModel.notMeasuredGroundLost
    .map((cell) => `<li class="not-measured">${escapeHtml(cell.keyword)} @ ${escapeHtml(cell.storeId)} (${escapeHtml(cell.city)}): not yet measured (placeholder fixture)</li>`)
    .join("\n");

  const stockAlertRows = viewModel.stockAlerts
    .map((alert) => `<li>${escapeHtml(alert.title)} out of stock at ${escapeHtml(alert.storeId)} on both ${escapeHtml(alert.persistentSinceDay)} and ${escapeHtml(viewModel.displayDay)}</li>`)
    .join("\n");

  const competitorLine = viewModel.competitorOnset
    ? `<p>${escapeHtml(viewModel.competitorOnset.brand)} holds ${viewModel.competitorOnset.latestSharePct ?? "?"}% of sponsored slots for "${escapeHtml(viewModel.competitorOnset.keyword)}" in ${escapeHtml(viewModel.competitorOnset.city)}, since ${escapeHtml(viewModel.competitorOnset.onsetDay)}${viewModel.competitorOnset.currentlyOngoing ? ", ongoing." : " (no longer ongoing)."}</p>`
    : `<p>No sustained competitor takeover detected in the one watched scenario ("protein bar", Bengaluru).</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Peakfuel -- Quick Shelf visibility</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 760px; margin: 2rem auto; color: #1a1a1a; }
  h1 { font-size: 1.1rem; color: #666; }
  .headline { font-size: 1.15rem; font-weight: 600; margin: 0.25rem 0; }
  .split { display: flex; gap: 2rem; margin: 1rem 0 1.5rem; }
  .split div { font-size: 1.1rem; }
  .coverage { color: #666; font-size: 0.9rem; margin-bottom: 1rem; }
  span.live { color: #0a7a2e; font-weight: 600; }
  span.stale { color: #a06a00; font-weight: 600; }
  span.not-measured, li.not-measured { color: #888; font-style: italic; }
  span.stub { color: #6a4fa0; font-weight: 600; border-bottom: 1px dashed #6a4fa0; }
  .cause { color: #666; font-size: 0.85em; }
  section { margin-bottom: 1.5rem; }
  section h2 { font-size: 0.95rem; color: #444; text-transform: uppercase; letter-spacing: 0.04em; }
  ul { padding-left: 1.2rem; }
  .stub-note { font-size: 0.8rem; color: #6a4fa0; }
</style>
</head>
<body>
<h1>Peakfuel -- Quick Shelf, ${escapeHtml(viewModel.displayDay)}</h1>
<div class="headline">${escapeHtml(renderSeriesHeadline("Owned (organic)", viewModel.organicHeadline))}</div>
<div class="headline">${escapeHtml(renderSeriesHeadline("Rented (sponsored)", viewModel.sponsoredHeadline))}</div>
${METRICS_ARE_STUB ? `<p class="stub-note">* placeholder numbers -- pending the shared metric module (visibility trend, volume-weighted rollup, owned-vs-rented split)</p>` : ""}

<div class="split">
  <div>Owned (organic): ${renderMetric(viewModel.ownedVsRented.owned, "%")}</div>
  <div>Rented (sponsored): ${renderMetric(viewModel.ownedVsRented.rented, "%")}</div>
</div>

<p class="coverage">Coverage: ${viewModel.coverage.measuredCells} of ${viewModel.coverage.totalCells} tracked (store, keyword) cells measured today.</p>

<section>
  <h2>Where we lost ground</h2>
  ${viewModel.groundLost.length > 0 ? `<ul>${groundLostRows}</ul>` : "<p>No measured losses right now.</p>"}
  ${viewModel.notMeasuredGroundLost.length > 0 ? `<ul>${notMeasuredRows}</ul>` : ""}
</section>

<section>
  <h2>Competitor activity</h2>
  ${competitorLine}
</section>

<section>
  <h2>Out of stock, and shouldn't be</h2>
  ${viewModel.stockAlerts.length > 0 ? `<ul>${stockAlertRows}</ul>` : "<p>Nothing persistently out of stock.</p>"}
</section>
</body>
</html>`;
}
