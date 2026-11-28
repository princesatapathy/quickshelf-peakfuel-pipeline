import type { PageViewModel } from "./page-view-model.ts";
import type { StubMetricValue } from "./metrics-stub.ts";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Never substitutes a bare number for a null value -- BACKGROUND.md:28's rule, made visible
// at render time, not just computed correctly and then flattened away.
function renderMetric(metric: StubMetricValue, unit = ""): string {
  if (metric.value === null) return `<span class="not-measured">not yet measured</span>`;
  const confidenceClass = metric.confidence >= 100 ? "live" : metric.confidence > 0 ? "stale" : "not-measured";
  return `<span class="${confidenceClass}">${metric.value}${unit}</span>`;
}

function renderHeadline(viewModel: PageViewModel): string {
  const { headline } = viewModel;
  if (headline.direction === "insufficient_data") {
    return "Not enough measured data yet to call a trend.";
  }
  if (headline.direction === "flat") {
    return "Visibility held steady.";
  }
  const verb = headline.direction === "up" ? "up" : "down";
  if (headline.cause === "stock") return `Visibility ${verb} -- a tracked product is out of stock and shouldn't be.`;
  if (headline.cause === "competitor") return `Visibility ${verb} -- a competitor took sponsored slots.`;
  if (headline.cause === "ads") return `Visibility ${verb} -- rented (sponsored) visibility dropped while owned held steady.`;
  if (headline.cause === "unclear") return `Visibility ${verb} -- cause not yet clear from the data.`;
  return `Visibility ${verb}.`;
}

export function renderPage(viewModel: PageViewModel): string {
  const groundLostRows = viewModel.groundLost
    .map((cell) => `<li>${escapeHtml(cell.keyword)} @ ${escapeHtml(cell.storeId)} (${escapeHtml(cell.city)}): ${cell.deltaSharePct}pp</li>`)
    .join("\n");

  const stockAlertRows = viewModel.stockAlerts
    .map((alert) => `<li>${escapeHtml(alert.title)} out of stock at ${escapeHtml(alert.storeId)} since ${escapeHtml(alert.persistentSinceDay)}</li>`)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Peakfuel -- Quick Shelf visibility</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 720px; margin: 2rem auto; color: #1a1a1a; }
  h1 { font-size: 1.1rem; color: #666; }
  .headline { font-size: 1.4rem; font-weight: 600; margin: 0.5rem 0 1.5rem; }
  .split { display: flex; gap: 2rem; margin-bottom: 1.5rem; }
  .split div { font-size: 1.1rem; }
  .split span.live { color: #0a7a2e; font-weight: 600; }
  .split span.stale { color: #a06a00; font-weight: 600; }
  .split span.not-measured, .not-measured { color: #888; font-style: italic; }
  section { margin-bottom: 1.5rem; }
  section h2 { font-size: 0.95rem; color: #444; text-transform: uppercase; letter-spacing: 0.04em; }
  ul { padding-left: 1.2rem; }
</style>
</head>
<body>
<h1>Peakfuel -- Quick Shelf, ${escapeHtml(viewModel.displayDay)}</h1>
<div class="headline">${escapeHtml(renderHeadline(viewModel))}</div>

<div class="split">
  <div>Owned (organic): ${renderMetric(viewModel.ownedVsRented.owned, "%")}</div>
  <div>Rented (sponsored): ${renderMetric(viewModel.ownedVsRented.rented, "%")}</div>
</div>

<section>
  <h2>Where we lost ground</h2>
  ${viewModel.groundLost.length > 0 ? `<ul>${groundLostRows}</ul>` : "<p>No measured losses right now.</p>"}
</section>

<section>
  <h2>Out of stock, and shouldn't be</h2>
  ${viewModel.stockAlerts.length > 0 ? `<ul>${stockAlertRows}</ul>` : "<p>Nothing persistently out of stock.</p>"}
</section>
</body>
</html>`;
}
