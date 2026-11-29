import type { PageViewModel, GroundLostRow } from "./page-view-model.ts";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatDisplayDay(isoDay: string): string {
  const date = new Date(`${isoDay}T00:00:00`);
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function pct(fraction: number | null): string {
  return fraction === null ? "&ndash;" : `${Math.round(fraction * 100)}`;
}

// Real CSS bars from the real 7-point trend -- the visual answer to "is it going up or down."
function renderSparkline(values: (number | null)[], colorClass: string): string {
  const measured = values.filter((v): v is number => v !== null);
  if (measured.length === 0) return `<div class="sparkline"></div>`;
  const max = Math.max(...measured);
  const min = Math.min(...measured);
  const range = max - min || 1;
  const bars = values
    .map((v, i) => {
      const isLast = i === values.length - 1;
      if (v === null) return `<div class="spark-bar spark-bar--missing" title="not measured"></div>`;
      const heightPct = Math.max(12, ((v - min) / range) * 100);
      return `<div class="spark-bar ${colorClass} ${isLast ? "spark-bar--current" : ""}" style="height:${heightPct}%"></div>`;
    })
    .join("");
  return `<div class="sparkline">${bars}</div>`;
}

function causeLabel(cause: string): string {
  if (cause === "competitor_push") return "a competitor is buying up the ad slots here";
  if (cause === "stockout") return "a product has been out of stock here";
  return "cause not clear yet";
}

// dropMagnitude is a volume-weighted ranking number (big-keyword losses count more, per
// BACKGROUND.md), not a percentage a non-technical reader should see directly -- rows are
// already sorted biggest-impact-first by the module itself, so the ranking order IS the
// "how bad is this" signal; render the fact of the loss and its cause, not the raw number.
function renderGroundLostRows(rows: GroundLostRow[], dotClass: "dot--amber" | "dot--blue"): string {
  return rows
    .slice(0, 5)
    .map(
      (row, i) =>
        `<li class="row"><span class="dot ${dotClass}"></span><span>${i === 0 ? "<strong>Biggest loss:</strong> " : ""}&ldquo;${escapeHtml(row.keyword)}&rdquo; shoppers at your ${escapeHtml(row.storeId)} store (${escapeHtml(row.city)}) &mdash; ${causeLabel(row.cause)}.</span></li>`,
    )
    .join("\n");
}

export function renderPage(viewModel: PageViewModel): string {
  const dayLabel = formatDisplayDay(viewModel.displayDay);
  const latest = viewModel.trend[viewModel.trend.length - 1];
  const organicSeries = viewModel.trend.map((p) => p.organicShare);
  const sponsoredSeries = viewModel.trend.map((p) => p.sponsoredShare);
  const coveragePct = Math.round((viewModel.coverage.measuredCells / viewModel.coverage.totalCells) * 100);

  const ownedDropRows = renderGroundLostRows(viewModel.ownedDrops, "dot--amber");
  const rentedDropRows = renderGroundLostRows(viewModel.rentedDrops, "dot--blue");

  const stockRows = viewModel.stockoutAlerts
    .map(
      (alert) =>
        `<li class="row"><span class="dot dot--amber"></span><span>${escapeHtml(alert.title)} &mdash; out of stock at your ${escapeHtml(alert.storeId)} store for ${alert.consecutiveOosDays} days running.</span></li>`,
    )
    .join("\n");

  const competitorRows = viewModel.dominanceAlerts
    .map(
      (alert) =>
        `<li class="row"><span class="dot dot--blue"></span><span>${escapeHtml(alert.brand)} has held almost every paid &ldquo;${escapeHtml(alert.keyword)}&rdquo; ad slot in ${escapeHtml(alert.city)} for ${alert.consecutiveDominantDays} days running.</span></li>`,
    )
    .join("\n");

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
  body { margin: 0; font-family: -apple-system, "Segoe UI", Roboto, "Inter", sans-serif; color: var(--ink); background: var(--page-bg); }
  header.site { display: flex; align-items: center; justify-content: space-between; padding: 16px 48px; background: var(--card-bg); border-bottom: 1px solid var(--gray-border); }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-mark { width: 32px; height: 32px; border-radius: 7px; background: var(--blue); color: #fff; font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: 15px; }
  .brand-name { font-weight: 700; font-size: 15px; line-height: 1.3; }
  .brand-sub { font-size: 11px; color: var(--gray-text); }
  .header-right { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--gray-text); }
  .badge { font-size: 11px; font-weight: 600; color: var(--blue); background: var(--blue-soft); padding: 5px 10px; border-radius: 100px; }
  main { max-width: 992px; margin: 0 auto; padding: 32px 48px 48px; display: flex; flex-direction: column; gap: 24px; }
  .headline-card { display: flex; background: var(--amber-soft); border-radius: 6px; overflow: hidden; }
  .headline-card .accent { width: 4px; background: var(--amber); flex-shrink: 0; }
  .headline-card .content { padding: 18px 24px; }
  .headline-card h1 { font-size: 20px; margin: 0; line-height: 1.4; }
  .card { background: var(--card-bg); border: 1px solid var(--gray-border); border-radius: 6px; padding: 20px 24px; box-shadow: 0 1px 3px rgba(10, 15, 25, 0.05); }
  .eyebrow { font-size: 11px; font-weight: 600; letter-spacing: 0.04em; color: var(--gray-text); text-transform: uppercase; margin: 0 0 14px; }
  .split { display: flex; gap: 56px; flex-wrap: wrap; }
  .stat-label { font-size: 13px; font-weight: 500; color: var(--gray-text); margin-bottom: 6px; }
  .stat-row { display: flex; align-items: center; gap: 16px; }
  .stat-value { font-size: 32px; font-weight: 700; line-height: 1; }
  .stat-value.green { color: var(--green); }
  .stat-value.blue { color: var(--blue); }
  .stat-sub { font-size: 12px; color: var(--gray-text); max-width: 280px; margin-top: 6px; }
  .sparkline { display: flex; align-items: flex-end; gap: 3px; height: 30px; width: 110px; }
  .spark-bar { flex: 1; border-radius: 1px; opacity: 0.35; background: #c6cacf; }
  .spark-bar--current { opacity: 1; }
  .spark-bar--missing { height: 6px !important; background: #e3e5e8; opacity: 1; }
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
  .dot { width: 8px; height: 8px; border-radius: 50%; margin-top: 4px; flex-shrink: 0; }
  .dot--amber { background: var(--amber); }
  .dot--blue { background: var(--blue); }
  footer.site { max-width: 992px; margin: 0 auto; padding: 16px 48px 40px; border-top: 1px solid var(--gray-border); font-size: 11px; color: var(--gray-text); }
  .ask-row { display: flex; gap: 10px; }
  #ask-input { flex: 1; padding: 10px 14px; border: 1px solid var(--gray-border); border-radius: 6px; font-size: 14px; font-family: inherit; }
  #ask-input:focus { outline: 2px solid var(--blue); outline-offset: 1px; }
  #ask-submit { padding: 10px 20px; border: none; border-radius: 6px; background: var(--blue); color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
  #ask-submit:disabled { opacity: 0.6; cursor: wait; }
  .ask-response { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--gray-border); display: flex; flex-direction: column; gap: 10px; }
  #ask-answer-text { margin: 0; font-size: 14px; line-height: 1.5; }
  .badge.verif--full { color: var(--green); background: #e6f4ea; }
  .badge.verif--partial { color: var(--amber); background: var(--amber-soft); }
  .badge.verif--none { color: #a4282f; background: #fbe9ea; }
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
    <div class="content"><h1>${escapeHtml(viewModel.headline)}</h1></div>
  </div>

  <div class="card">
    <p class="eyebrow">How shoppers found you</p>
    <div class="split">
      <div>
        <div class="stat-label">Found you for free</div>
        <div class="stat-row">
          <div class="stat-value green">${pct(latest.organicShare)}%</div>
          ${renderSparkline(organicSeries, "green")}
        </div>
        <div class="stat-sub">Showed up in a search without you paying for an ad.</div>
      </div>
      <div>
        <div class="stat-label">Found you through ads</div>
        <div class="stat-row">
          <div class="stat-value blue">${pct(latest.sponsoredShare)}%</div>
          ${renderSparkline(sponsoredSeries, "blue")}
        </div>
        <div class="stat-sub">Only showed up because you paid for a sponsored slot.</div>
      </div>
    </div>
    <p class="card-footnote">Why two numbers, not one: if you stopped paying for ads tomorrow, the second number disappears. Keeping them separate shows which visibility is actually yours. (Small chart = last ${viewModel.trend.length} days; a gray bar means that day wasn't measured.)</p>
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
    <h2 class="section-title"><span class="dot dot--amber" style="width:14px;height:14px;"></span>Where you lost ground, found for free</h2>
    <p class="section-help">Searches where fewer shoppers found Peakfuel without an ad, biggest losses first. Kept separate from paid below &mdash; losing free visibility and losing paid visibility mean different things.</p>
    ${viewModel.ownedDrops.length > 0 ? `<ul class="rows">${ownedDropRows}</ul>` : `<p class="section-help">No measured losses right now.</p>`}
  </div>

  <div class="card">
    <h2 class="section-title"><span class="dot dot--blue" style="width:14px;height:14px;"></span>Where you lost ground, found through ads</h2>
    <p class="section-help">Searches where fewer shoppers found Peakfuel through a sponsored slot, biggest losses first.</p>
    ${viewModel.rentedDrops.length > 0 ? `<ul class="rows">${rentedDropRows}</ul>` : `<p class="section-help">No measured losses right now.</p>`}
  </div>

  <div class="card">
    <h2 class="section-title"><span class="dot dot--blue" style="width:14px;height:14px;"></span>Competitor activity</h2>
    <p class="section-help">Sponsored ad slots a competitor has held for 3+ days running &mdash; not routine day-to-day noise.</p>
    ${competitorRows.length > 0 ? `<ul class="rows">${competitorRows}</ul>` : `<p class="section-help">No sustained competitor takeover right now.</p>`}
  </div>

  <div class="card">
    <h2 class="section-title"><span class="dot dot--amber" style="width:14px;height:14px;"></span>Out of stock, and it shouldn't be</h2>
    <p class="section-help">Your own products that have been out of stock for 3+ days running, so this isn't a one-off glitch.</p>
    ${stockRows.length > 0 ? `<ul class="rows">${stockRows}</ul>` : `<p class="section-help">Nothing persistently out of stock.</p>`}
  </div>

  <div class="card">
    <h2 class="section-title"><span class="dot dot--blue" style="width:14px;height:14px;"></span>Ask a question</h2>
    <p class="section-help">Plain-English questions about this data, e.g. "how did we do on protein bar this week?" Every answer is checked before it's shown -- the label below it says how.</p>
    <form id="ask-form">
      <div class="ask-row">
        <input id="ask-input" type="text" placeholder="Ask about stores, keywords, stock, or competitors&hellip;" autocomplete="off" required>
        <button type="submit" id="ask-submit">Ask</button>
      </div>
    </form>
    <div id="ask-response" class="ask-response" hidden>
      <p id="ask-answer-text"></p>
      <span id="ask-verification-badge" class="badge"></span>
    </div>
  </div>
</main>

<script>
(function () {
  var VERIFICATION_LABELS = {
    fully_verified: { text: "Fully verified", className: "verif--full" },
    mechanically_verified_only: { text: "Checked, not independently confirmed", className: "verif--partial" },
    unverified: { text: "Not verified -- treat with caution", className: "verif--none" },
    assistant_unavailable: { text: "Assistant unavailable", className: "verif--none" }
  };

  var form = document.getElementById("ask-form");
  var input = document.getElementById("ask-input");
  var submitButton = document.getElementById("ask-submit");
  var responseBox = document.getElementById("ask-response");
  var answerTextEl = document.getElementById("ask-answer-text");
  var badgeEl = document.getElementById("ask-verification-badge");

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var question = input.value.trim();
    if (!question) return;

    submitButton.disabled = true;
    submitButton.textContent = "Asking…";
    responseBox.hidden = true;

    fetch("/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: question })
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (data.error) {
          answerTextEl.textContent = "Something went wrong: " + data.error;
          badgeEl.textContent = "";
          badgeEl.className = "badge";
        } else {
          answerTextEl.textContent = data.answerText;
          var label = VERIFICATION_LABELS[data.verificationLabel] || { text: data.verificationLabel, className: "verif--none" };
          badgeEl.textContent = label.text;
          badgeEl.className = "badge " + label.className;
        }
        responseBox.hidden = false;
      })
      .catch(function (err) {
        answerTextEl.textContent = "Something went wrong: " + err;
        badgeEl.textContent = "";
        badgeEl.className = "badge";
        responseBox.hidden = false;
      })
      .finally(function () {
        submitButton.disabled = false;
        submitButton.textContent = "Ask";
      });
  });
})();
</script>

<footer class="site">
  Built from the QuickShelf crawl + verification pipeline. Numbers you don't see here were not measured, not assumed.
</footer>
</body>
</html>`;
}
