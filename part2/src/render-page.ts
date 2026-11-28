import type { PageViewModel, GroundLostRow } from "./page-view-model.ts";
import type { StubMetricValue } from "./metrics-stub.ts";
import { METRICS_ARE_STUB } from "./metrics-stub.ts";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatDisplayDay(isoDay: string): string {
  const date = new Date(`${isoDay}T00:00:00`);
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

// Renders the actual CSS bars for a 7-point trend -- the real visual equivalent of the
// Figma mockup's sparkline, built from real div heights, not an image.
function renderSparkline(values: number[], colorClass: string): string {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = max - min || 1;
  const bars = values
    .map((v, i) => {
      const heightPct = Math.max(12, ((v - min) / range) * 100);
      const isLast = i === values.length - 1;
      return `<div class="spark-bar ${colorClass} ${isLast ? "spark-bar--current" : ""}" style="height:${heightPct}%"></div>`;
    })
    .join("");
  return `<div class="sparkline">${bars}</div>`;
}

function renderMetricValue(metric: StubMetricValue): string {
  if (metric.value === null) return `<span class="not-measured">not yet measured</span>`;
  return `${metric.value}`;
}

function renderGroundLostRow(row: GroundLostRow): string {
  const value = row.deltaSharePct.value;
  if (value === null) {
    return `<li class="row row--muted"><span class="dot dot--muted"></span><span>${escapeHtml(row.keyword)} at your ${escapeHtml(row.storeId)} store (${escapeHtml(row.city)}) &mdash; not yet measured today.</span></li>`;
  }
  if (value >= 0) return ""; // this section is specifically about losses; a gain/flat row has nothing to report here
  return `<li class="row"><span class="dot dot--amber"></span><span>&ldquo;${escapeHtml(row.keyword)}&rdquo; shoppers at your ${escapeHtml(row.storeId)} store (${escapeHtml(row.city)}) &mdash; down ${Math.abs(value)} points versus usual.</span></li>`;
}

export function renderPage(viewModel: PageViewModel): string {
  const dayLabel = formatDisplayDay(viewModel.displayDay);
  const owned = viewModel.ownedVsRented.owned;
  const rented = viewModel.ownedVsRented.rented;
  const organicSeries = viewModel.visibilityTrend.map((p) => p.organicShare.value ?? 0);
  const sponsoredSeries = viewModel.visibilityTrend.map((p) => p.sponsoredShare.value ?? 0);
  const coveragePct = Math.round((viewModel.coverage.measuredCells / viewModel.coverage.totalCells) * 100);

  const groundLostRows = viewModel.groundLost.map(renderGroundLostRow).filter(Boolean).join("\n");
  const hasGroundLostRows = groundLostRows.length > 0;

  const previewBadge = METRICS_ARE_STUB
    ? `<p class="preview-note">Marked content below uses placeholder example numbers while the shared metrics module is being wired in &mdash; never presented as today's real finding.</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Peakfuel &middot; Quick Shelf visibility</title>
<style>
  :root {
    --ink: #17191c;
    --gray-text: #6b7177;
    --gray-border: #e3e5e8;
    --page-bg: #f9fafb;
    --card-bg: #ffffff;
    --blue: #0f62fe;
    --blue-soft: #e8f0ff;
    --green: #11893e;
    --amber: #bc7509;
    --amber-soft: #fff5e6;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, "Segoe UI", Roboto, "Inter", sans-serif;
    color: var(--ink);
    background: var(--page-bg);
  }
  header.site {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 48px;
    background: var(--card-bg);
    border-bottom: 1px solid var(--gray-border);
  }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-mark {
    width: 32px; height: 32px; border-radius: 7px;
    background: var(--blue); color: #fff; font-weight: 700;
    display: flex; align-items: center; justify-content: center; font-size: 15px;
  }
  .brand-name { font-weight: 700; font-size: 15px; line-height: 1.3; }
  .brand-sub { font-size: 11px; color: var(--gray-text); }
  .header-right { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--gray-text); }
  .badge {
    font-size: 11px; font-weight: 600; color: var(--blue); background: var(--blue-soft);
    padding: 5px 10px; border-radius: 100px;
  }
  main { max-width: 992px; margin: 0 auto; padding: 32px 48px 48px; display: flex; flex-direction: column; gap: 24px; }
  .headline-card {
    display: flex; background: var(--amber-soft); border-radius: 6px; overflow: hidden;
  }
  .headline-card .accent { width: 4px; background: var(--amber); flex-shrink: 0; }
  .headline-card .content { padding: 18px 24px; }
  .headline-card h1 { font-size: 22px; margin: 0 0 4px; }
  .headline-card p { margin: 0; font-size: 14px; color: var(--gray-text); max-width: 68ch; }
  .card {
    background: var(--card-bg); border: 1px solid var(--gray-border); border-radius: 6px;
    padding: 20px 24px; box-shadow: 0 1px 3px rgba(10, 15, 25, 0.05);
  }
  .eyebrow { font-size: 11px; font-weight: 600; letter-spacing: 0.04em; color: var(--gray-text); text-transform: uppercase; margin: 0 0 14px; }
  .split { display: flex; gap: 56px; flex-wrap: wrap; }
  .stat-label { font-size: 13px; font-weight: 500; color: var(--gray-text); margin-bottom: 6px; }
  .stat-row { display: flex; align-items: center; gap: 16px; }
  .stat-value { font-size: 32px; font-weight: 700; line-height: 1; }
  .stat-value.green { color: var(--green); }
  .stat-value.blue { color: var(--blue); }
  .stat-sub { font-size: 12px; color: var(--gray-text); max-width: 280px; margin-top: 6px; }
  .sparkline { display: flex; align-items: flex-end; gap: 3px; height: 30px; width: 110px; }
  .spark-bar { flex: 1; border-radius: 1px; opacity: 0.35; }
  .spark-bar--current { opacity: 1; }
  .spark-bar.green { background: var(--green); }
  .spark-bar.blue { background: var(--blue); }
  .card-footnote { font-size: 12px; color: var(--gray-text); margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--gray-border); }
  .meter-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; }
  .meter-head strong { font-size: 13px; font-weight: 500; }
  .meter-head span { font-size: 13px; font-weight: 700; color: var(--gray-text); }
  .meter-track { height: 8px; background: #e9ebed; border-radius: 4px; overflow: hidden; }
  .meter-fill { height: 100%; background: var(--green); border-radius: 4px; }
  .section-title { display: flex; align-items: center; gap: 10px; margin: 0 0 6px; font-size: 15px; font-weight: 700; }
  .section-title .dot { width: 14px; height: 14px; }
  .section-help { font-size: 12px; color: var(--gray-text); margin: 0 0 12px; }
  ul.rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .row { display: flex; align-items: flex-start; gap: 10px; font-size: 13px; }
  .row--muted { color: var(--gray-text); font-style: italic; }
  .dot { width: 8px; height: 8px; border-radius: 50%; margin-top: 4px; flex-shrink: 0; }
  .dot--amber { background: var(--amber); }
  .dot--blue { background: var(--blue); }
  .dot--muted { background: #c6cacf; }
  .not-measured { color: #9aa0a6; font-style: italic; }
  .preview-note { font-size: 11px; color: #8a6d16; background: #fffbea; border: 1px solid #f4e3a1; border-radius: 4px; padding: 8px 12px; margin: 0; }
  footer.site { max-width: 992px; margin: 0 auto; padding: 16px 48px 40px; border-top: 1px solid var(--gray-border); font-size: 11px; color: var(--gray-text); }
</style>
</head>
<body>
<header class="site">
  <div class="brand">
    <div class="brand-mark">P</div>
    <div>
      <div class="brand-name">Peakfuel</div>
      <div class="brand-sub">Quick Shelf visibility</div>
    </div>
  </div>
  <div class="header-right">
    <span class="badge">Daily report</span>
    <span>${escapeHtml(dayLabel)}</span>
  </div>
</header>

<main>
  <div class="headline-card">
    <div class="accent"></div>
    <div class="content">
      <h1>Here's how Peakfuel showed up in search today</h1>
      <p>Owned and paid visibility, where ground was gained or lost, and anything out of stock that shouldn't be &mdash; in plain language, no jargon.</p>
    </div>
  </div>
  ${previewBadge}

  <div class="card">
    <p class="eyebrow">How shoppers found you</p>
    <div class="split">
      <div>
        <div class="stat-label">Found you for free</div>
        <div class="stat-row">
          <div class="stat-value green">${renderMetricValue(owned)}%</div>
          ${renderSparkline(organicSeries, "green")}
        </div>
        <div class="stat-sub">Showed up in a search without you paying for an ad.</div>
      </div>
      <div>
        <div class="stat-label">Found you through ads</div>
        <div class="stat-row">
          <div class="stat-value blue">${renderMetricValue(rented)}%</div>
          ${renderSparkline(sponsoredSeries, "blue")}
        </div>
        <div class="stat-sub">Only showed up because you paid for a sponsored slot.</div>
      </div>
    </div>
    <p class="card-footnote">Why two numbers, not one: if you stopped paying for ads tomorrow, the second number disappears. Keeping them separate shows which visibility is actually yours. (Small chart = last 7 days.)</p>
  </div>

  <div class="card">
    <div class="meter-head">
      <strong>How much of your business we checked today</strong>
      <span>${viewModel.coverage.measuredCells} of ${viewModel.coverage.totalCells}</span>
    </div>
    <div class="meter-track"><div class="meter-fill" style="width:${coveragePct}%"></div></div>
    <p class="card-footnote" style="margin-top:10px;padding-top:0;border-top:none;">The rest haven't reported in yet &mdash; we never guess, we just mark them as not checked.</p>
  </div>

  <div class="card">
    <h2 class="section-title"><span class="dot dot--amber" style="width:14px;height:14px;"></span>Where you lost ground</h2>
    <p class="section-help">Searches where fewer shoppers saw Peakfuel today compared to usual.</p>
    ${hasGroundLostRows ? `<ul class="rows">${groundLostRows}</ul>` : `<p class="section-help">No measured losses right now.</p>`}
  </div>

  <div class="card">
    <h2 class="section-title"><span class="dot dot--blue" style="width:14px;height:14px;"></span>Competitor activity &amp; out-of-stock alerts</h2>
    <p class="section-help">Pending the shared metrics module (this worktree's own detection logic was retired to avoid computing it twice &mdash; see Chatlog.md). Will show here once wired in.</p>
  </div>
</main>

<footer class="site">
  Built from the QuickShelf crawl + verification pipeline. Numbers you don't see here were not measured, not assumed.
</footer>
</body>
</html>`;
}
