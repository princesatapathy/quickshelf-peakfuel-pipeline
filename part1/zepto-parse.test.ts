import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseCard,
  parseCards,
  extractCardsFromRawPayload,
  extractCardsFromSearchResponse,
  type ZeptoRawCard,
} from './zepto-parse.js';

const fixture: ZeptoRawCard[] = JSON.parse(
  readFileSync(new URL('./fixtures/zepto-cards-sample.json', import.meta.url), 'utf-8'),
);

test('parseCards extracts all three real sample cards', () => {
  const products = parseCards(fixture);
  assert.equal(products.length, 3);
});

test('converts paise to rupees correctly', () => {
  const [first] = parseCards(fixture);
  // discountedSellingPrice: 22800 paise -> 228 rupees
  assert.equal(first.priceRupees, 228);
});

test('preserves position for search-rank tracking', () => {
  const products = parseCards(fixture);
  assert.deepEqual(
    products.map((p) => p.position),
    [0, 1, 2],
  );
});

test('derives outOfStock from availableQuantity when the explicit flag is missing', () => {
  const card: ZeptoRawCard = {
    cardData: { product: { name: 'No Flag Product' }, discountedSellingPrice: 100, availableQuantity: 0 },
    position: 0,
  };
  const product = parseCard(card);
  assert.equal(product?.outOfStock, true);
});

test('respects an explicit outOfStock flag even if availableQuantity is nonzero', () => {
  // Real-world case: Zepto showed inventory numbers alongside a separate
  // outOfStock boolean in captured data -- don't let one silently override the other.
  const card: ZeptoRawCard = {
    cardData: {
      product: { name: 'Flagged Product' },
      discountedSellingPrice: 100,
      availableQuantity: 5,
      outOfStock: true,
    },
    position: 0,
  };
  const product = parseCard(card);
  assert.equal(product?.outOfStock, true);
});

test('returns null for a card with no product name (merchandising banner, not a product)', () => {
  const card: ZeptoRawCard = { cardData: { discountedSellingPrice: 100 }, position: 0 };
  assert.equal(parseCard(card), null);
});

test('returns null for a card with no price (incomplete/malformed data)', () => {
  const card: ZeptoRawCard = { cardData: { product: { name: 'Priceless' } }, position: 0 };
  assert.equal(parseCard(card), null);
});

test('parseCards silently drops invalid cards rather than throwing', () => {
  const mixed: ZeptoRawCard[] = [
    fixture[0],
    { cardData: { product: { name: 'No price here' } }, position: 99 },
  ];
  const products = parseCards(mixed);
  assert.equal(products.length, 1);
});

// --- extractCardsFromRawPayload: pulling cardData out of the raw escaped
// page payload. Synthetic but faithful to the real structure captured
// earlier (see JOURNEY.md section 8) -- backslash-escaped quotes, and
// critically a NESTED object inside the first card's cardData (meta.tagsV2),
// which is exactly what broke the original regex-based extraction (it
// closed on the first unmatched `}`, truncating before "product").
const SYNTHETIC_PAYLOAD =
  '...some React Flight framing noise before...' +
  '{\\"cardData\\":{\\"availableQuantity\\":8,\\"discountedSellingPrice\\":22800,' +
  '\\"discountPercent\\":4,\\"outOfStock\\":false,' +
  '\\"meta\\":{\\"tags\\":[{\\"type\\":null}],\\"tagsV2\\":{\\"P0\\":{\\"width\\":88,\\"height\\":36}}},' +
  '\\"product\\":{\\"brand\\":\\"Nutella 2024\\",\\"name\\":\\"Nutella Hazelnut Spread\\"}},' +
  '\\"position\\":0,\\"type\\":\\"PRODUCT\\"}' +
  ',{\\"cardData\\":{\\"availableQuantity\\":0,\\"discountedSellingPrice\\":5000,' +
  '\\"outOfStock\\":true,\\"product\\":{\\"brand\\":\\"Test\\",\\"name\\":\\"Second Item\\"}},' +
  '\\"position\\":1,\\"type\\":\\"PRODUCT\\"}' +
  '...trailing noise...';

test('extractCardsFromRawPayload finds both cards despite nested objects', () => {
  const cards = extractCardsFromRawPayload(SYNTHETIC_PAYLOAD);
  assert.equal(cards.length, 2);
});

test('extractCardsFromRawPayload does not truncate on nested braces (the original regex bug)', () => {
  const cards = extractCardsFromRawPayload(SYNTHETIC_PAYLOAD);
  // If brace-matching were broken (closing on the first unmatched `}`,
  // inside meta.tagsV2), "product" -- which comes after the nested object
  // -- would be silently missing entirely.
  assert.equal(cards[0].cardData?.product?.name, 'Nutella Hazelnut Spread');
});

test('extractCardsFromRawPayload captures sibling position correctly', () => {
  const cards = extractCardsFromRawPayload(SYNTHETIC_PAYLOAD);
  assert.deepEqual(cards.map((c) => c.position), [0, 1]);
});

test('end-to-end: extract + parse the synthetic payload yields clean ZeptoProduct objects', () => {
  const products = parseCards(extractCardsFromRawPayload(SYNTHETIC_PAYLOAD));
  assert.equal(products.length, 2);
  assert.equal(products[0].name, 'Nutella Hazelnut Spread');
  assert.equal(products[0].priceRupees, 228);
  assert.equal(products[1].outOfStock, true);
});

test('extractCardsFromRawPayload returns empty array, not a throw, when no cardData marker exists', () => {
  assert.deepEqual(extractCardsFromRawPayload('no product data here at all'), []);
});

// --- extractCardsFromSearchResponse: the REAL search results. Fixture is a
// verbatim response body of POST bff-gateway.zepto.com/user-search-service/
// api/v3/search, captured live by zepto-network-capture.ts (JOURNEY.md s.16).
const searchResponse = JSON.parse(
  readFileSync(new URL('./fixtures/zepto-search-v3-response.json', import.meta.url), 'utf-8'),
);
const searchExtraction = extractCardsFromSearchResponse(searchResponse);
const searchProducts = parseCards(searchExtraction.cards);

test('search API: 30 ranked results on page 0, of 246 total', () => {
  assert.equal(searchProducts.length, 30);
  assert.equal(searchExtraction.totalProductCount, 246);
  assert.equal(searchExtraction.hasReachedEnd, false);
});

test('search API: position 0 is fully populated, including an integer stock count', () => {
  assert.deepEqual(searchProducts[0], {
    name: 'Tata 1mg Ultra Clean Whey Protein | Concentrate+Isolate | Hazelnut Chocolate',
    brand: 'Tata 1mg',
    availableQuantity: 2,
    outOfStock: false,
    priceRupees: 145,
    mrpRupees: 150,
    discountPercent: 3,
    position: 0,
    productVariantId: 'ae3e9861-411c-4b02-a2bc-aa7105c3b49f',
    packSize: '1 pack (36 g)',
    storeId: '8a278c72-1366-4926-b81e-ecc6e64df2a7',
    isSponsored: false,
  });
});

test('search API: positions are the contiguous on-screen slots 0..29', () => {
  assert.deepEqual(
    searchProducts.map((p) => p.position),
    searchProducts.map((_, i) => i),
  );
});

test('search API: SPONSORED tags mark exactly the 15 slots the page rendered with an "Ad" badge', () => {
  // Cross-checked against the DOM of the same page (zepto-dom-parse.ts on
  // fixtures/zepto-search-whey-protein-with-ads.html): same pvid in every
  // slot, and these exact slots carried data-slot-id="SponsorTag".
  assert.deepEqual(
    searchProducts.filter((p) => p.isSponsored).map((p) => p.position),
    [1, 3, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28],
  );
});

test('search API: ignores non-result widgets (filters, sponsored-brand banners, cross-sell)', () => {
  const crossSellOnly = { layout: searchResponse.layout.filter((w: { widgetName: string }) => !w.widgetName.startsWith('SEARCHED_PRODUCTS')) };
  assert.deepEqual(extractCardsFromSearchResponse(crossSellOnly).cards, []);
});

test('search API: a body with no layout throws instead of silently returning nothing', () => {
  assert.throws(() => extractCardsFromSearchResponse({}), /no `layout`/);
});
