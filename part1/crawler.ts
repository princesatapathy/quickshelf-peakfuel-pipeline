/**
 * Netr take-home Part 1. Collects Zepto's real search results for 3
 * Bengaluru addresses x 10 keywords, via the same interception approach
 * proven in the earlier research (zepto-probe.ts): navigate the real page,
 * never call the API directly (Node's own HTTP stack gets 403s -- see
 * KNOWN_ISSUES.md), intercept POST .../user-search-service/api/v3/search.
 *
 * Usage: npx tsx crawler.ts
 * Output: out/zepto-results.csv, raw bodies saved to fixtures/raw/.
 */
import { writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { launchManagedChrome } from './lib/chrome-cdp.js';
import { extractCardsFromSearchResponse, parseCards, type ZeptoProduct } from './zepto-parse.js';

const ADDRESSES: { locality: string; query: string; suggestionMatch: string }[] = [
  {
    locality: 'Koramangala 5th Block, 560095',
    query: 'Koramangala 5th Block, Bengaluru',
    suggestionMatch: '5th Block, Koramangala, Bengaluru, Karnataka, India',
  },
  {
    locality: 'Whitefield (ITPL Main Road), 560066',
    query: 'Whitefield ITPL Main Road, Bengaluru',
    suggestionMatch: 'ITPL Main Road, Maruthi Nagar, KIADB Export Promotion Industrial Area, Whitefield, Bengaluru, Karnataka, India',
  },
  {
    locality: 'Yelahanka New Town, 560064',
    query: 'Yelahanka New Town, Bengaluru',
    suggestionMatch: 'Yelahanka New Town, Bengaluru, Karnataka, India',
  },
];
const KEYWORDS = [
  'protein bar', 'peanut butter', 'greek yogurt', 'cold coffee', 'energy drink',
  'dark chocolate', 'muesli', 'ice cream', 'chips', 'paneer',
];
const SEARCH_API_PATH = '/user-search-service/api/v3/search';
const CSV_PATH = new URL('./out/zepto-results.csv', import.meta.url);
const RAW_DIR = new URL('./fixtures/raw/', import.meta.url);
const CSV_HEADER = 'locality,keyword,position,product,brand,sponsored,price,in_stock,units_available,store_id,crawled_at';

function csvEscape(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function rowsToCsv(locality: string, keyword: string, products: ZeptoProduct[], crawledAt: string): string {
  return products
    .map((p) =>
      [
        locality, keyword, p.position, p.name, p.brand ?? '', p.isSponsored ? 'yes' : 'no',
        p.priceRupees, p.outOfStock ? 'no' : 'yes', p.availableQuantity, p.storeId ?? '', crawledAt,
      ].map(csvEscape).join(','),
    )
    .join('\n');
}

/**
 * Opens the location picker (either "Select Location" on a fresh profile, or
 * the current address button once one's set -- both open the same modal),
 * types the query, clicks the matching suggestion row, then confirms the
 * map pin-drop step ("Confirm & Continue") that follows it -- selecting a
 * suggestion alone does NOT set the address, confirmed live (see
 * out/addr-after-click.png from manual probing).
 */
async function setAddress(page: import('playwright').Page, addressQuery: string, suggestionMatch: string): Promise<string> {
  // `[data-testid="user-address"]` is stable regardless of the current label
  // (reads "Select Location" on a fresh profile, the resolved zone once set --
  // text-matching the label itself breaks the moment the address changes).
  await page.locator('[data-testid="user-address"]').first().click({ timeout: 8000 });
  await page.waitForTimeout(800);

  await page.getByPlaceholder('Search a new address').click();
  await page.keyboard.type(addressQuery, { delay: 60 });
  await page.waitForTimeout(2200);
  await page.getByText(suggestionMatch, { exact: false }).first().click({ timeout: 8000 });
  await page.waitForTimeout(1500);
  await page.getByText('Confirm & Continue', { exact: false }).click({ timeout: 8000 });
  await page.waitForTimeout(2500);

  return page.locator('header').innerText().catch(() => '(could not read header)');
}

async function searchOnce(page: import('playwright').Page, keyword: string): Promise<{ products: ZeptoProduct[]; raw: string } | null> {
  const searchApiResponse = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === SEARCH_API_PATH,
    { timeout: 20_000 },
  );
  await page.goto(`https://www.zepto.com/search?query=${encodeURIComponent(keyword)}`, { waitUntil: 'load', timeout: 30_000 });
  const response = await searchApiResponse.catch(() => null);
  if (!response) {
    console.error(`  [${keyword}] no search API response within 20s -- skipping (endpoint moved, or blocked)`);
    return null;
  }
  if (response.status() !== 200) {
    console.error(`  [${keyword}] HTTP ${response.status()} -- skipping`);
    return null;
  }
  const raw = await response.text();
  const { cards } = extractCardsFromSearchResponse(JSON.parse(raw));
  return { products: parseCards(cards), raw };
}

async function main(): Promise<void> {
  mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
  mkdirSync(RAW_DIR, { recursive: true });
  writeFileSync(CSV_PATH, CSV_HEADER + '\n', 'utf-8');

  const chrome = await launchManagedChrome({ headless: false, onProgress: (m) => console.log('[chrome]', m) });
  console.log(`navigator.webdriver: ${chrome.runtime.webdriver} (must be false to look real)`);
  const existing = chrome.context.pages().find((p) => !p.isClosed() && p.url().includes('zepto.com'));
  const page = existing ?? (await chrome.context.newPage());

  let totalRows = 0;
  for (const { locality, query, suggestionMatch } of ADDRESSES) {
    console.log(`\n=== address: ${locality} ===`);
    await page.goto('https://www.zepto.com', { waitUntil: 'load', timeout: 30_000 });
    await page.waitForTimeout(2000);
    const resolvedZone = await setAddress(page, query, suggestionMatch);
    console.log('resolved zone (header):', resolvedZone.split('\n').slice(0, 2).join(' / '));

    for (const keyword of KEYWORDS) {
      const result = await searchOnce(page, keyword);
      const crawledAt = new Date().toISOString();
      if (!result) continue;
      const { products, raw } = result;
      const safeName = `${locality.split(',')[0].replace(/[^\w-]+/g, '_')}__${keyword.replace(/[^\w-]+/g, '_')}.json`;
      writeFileSync(new URL(safeName, RAW_DIR), raw, 'utf-8');
      if (products.length > 0) {
        appendFileSync(CSV_PATH, rowsToCsv(locality, keyword, products, crawledAt) + '\n', 'utf-8');
        totalRows += products.length;
      }
      console.log(`  [${keyword}] ${products.length} rows (${products.filter((p) => p.isSponsored).length} sponsored)`);
      await page.waitForTimeout(1500 + Math.random() * 1000); // politeness delay between searches
    }
  }

  console.log(`\n${totalRows} total rows written to ${CSV_PATH.pathname}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('CRAWL FAILED:', err);
  process.exit(1);
});
