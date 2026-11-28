import type { PageViewModel, GroundLostRow } from "./page-view-model.ts";
import type { StubMetricValue } from "./metrics-stub.ts";
import { METRICS_ARE_STUB } from "./metrics-stub.ts";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Never substitutes a bare number for a null value (BACKGROUND.md:28), and never renders a
// stub-sourced number the same way as real "Live" data.
function renderMetric(metric: StubMetricValue, unit = ""): string {
  if (metric.value === null) return `<span class="not-measured">not yet measured</span>`;
  if (METRICS_ARE_STUB) return `<span class="stub" title="placeholder -- pending the shared metric module">${metric.value}${unit}*</span>`;
  const confidenceClass = metric.confidence >= 100 ? "live" : metric.confidence > 0 ? "stale" : "not-measured";
  return `<span class="${confidenceClass}">${metric.value}${unit}</span>`;
}

function renderGroundLostRow(row: GroundLostRow): string {
  return `<li>${escapeHtml(row.keyword)} @ ${escapeHtml(row.storeId)} (${escapeHtml(row.city)}): ${renderMetric(row.deltaSharePct, "pp")}</li>`;
}

export function renderPage(viewModel: PageViewModel): string {
  const groundLostRows = viewModel.groundLost.map(renderGroundLostRow).join("\n");
  const latestOrganic = viewModel.visibilityTrend[viewModel.visibilityTrend.length - 1]?.organicShare;
  const latestSponsored = viewModel.visibilityTrend[viewModel.visibilityTrend.length - 1]?.sponsoredShare;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Peakfuel -- Quick Shelf visibility</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 760px; margin: 2rem auto; color: #1a1a1a; }
  h1 { font-size: 1.1rem; color: #666; }
  .split { display: flex; gap: 2rem; margin: 1rem 0 1.5rem; }
  .split div { font-size: 1.1rem; }
  .coverage { color: #666; font-size: 0.9rem; margin-bottom: 1rem; }
  span.live { color: #0a7a2e; font-weight: 600; }
  span.stale { color: #a06a00; font-weight: 600; }
  span.not-measured { color: #888; font-style: italic; }
  span.stub { color: #6a4fa0; font-weight: 600; border-bottom: 1px dashed #6a4fa0; }
  section { margin-bottom: 1.5rem; }
  section h2 { font-size: 0.95rem; color: #444; text-transform: uppercase; letter-spacing: 0.04em; }
  ul { padding-left: 1.2rem; }
  .stub-note { font-size: 0.8rem; color: #6a4fa0; }
  .pending { color: #888; font-style: italic; }
</style>
</head>
<body>
<h1>Peakfuel -- Quick Shelf, ${escapeHtml(viewModel.displayDay)}</h1>
${METRICS_ARE_STUB ? `<p class="stub-note">* placeholder numbers -- pending the shared metric module (visibility trend, volume-weighted rollup, owned-vs-rented split, ground-lost ranking, headline/cause detection)</p>` : ""}

<div class="split">
  <div>Owned (organic): ${renderMetric(viewModel.ownedVsRented.owned, "%")} ${latestOrganic ? `(trend: ${renderMetric(latestOrganic, "%")})` : ""}</div>
  <div>Rented (sponsored): ${renderMetric(viewModel.ownedVsRented.rented, "%")} ${latestSponsored ? `(trend: ${renderMetric(latestSponsored, "%")})` : ""}</div>
</div>

<p class="coverage">Coverage: ${viewModel.coverage.measuredCells} of ${viewModel.coverage.totalCells} tracked (store, keyword) cells measured today (page 1).</p>

<section>
  <h2>Where we lost ground</h2>
  ${viewModel.groundLost.length > 0 ? `<ul>${groundLostRows}</ul>` : "<p>No measured losses right now.</p>"}
</section>

<section>
  <h2>Competitor activity, stockouts, and the one-line headline</h2>
  <p class="pending">Pending the shared metric module's detectSustainedSponsoredDominance / detectSustainedStockout / computeHeadline -- not duplicated in this layer. See Chatlog.md.</p>
</section>
</body>
</html>`;
}
