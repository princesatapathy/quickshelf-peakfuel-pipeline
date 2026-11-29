/**
 * Pure parsing logic, zero Playwright/browser dependency on purpose --
 * testable and iterable without a live site or a Chrome session. See
 * JOURNEY.md section 9: every earlier parser iteration required a full
 * browser round-trip to verify, which is what made debugging this slow.
 *
 * Input is Zepto's own `{cardData, position}` product card shape. Two real
 * sources produce it:
 * - the search API, `POST bff-gateway.zepto.com/user-search-service/api/v3/search`
 *   (each item's `productResponse` IS this cardData shape) -- the real search
 *   results; see `extractCardsFromSearchResponse` and JOURNEY.md section 16.
 * - the page's RSC flight payload -- same shape, but only an unrelated
 *   recommendation rail (JOURNEY.md section 12); `extractCardsFromRawPayload`.
 */

export interface ZeptoRawCard {
  cardData?: {
    availableQuantity?: number;
    discountedSellingPrice?: number;
    discountPercent?: number;
    mrp?: number;
    outOfStock?: boolean;
    isActive?: boolean;
    maxAllowedQuantity?: number;
    storeId?: string;
    meta?: { tagsV2?: Record<string, { tagType?: string }> };
    product?: {
      brand?: string;
      name?: string;
    };
    productVariant?: { id?: string; formattedPacksize?: string };
  };
  position?: number;
  type?: string;
}

export interface ZeptoProduct {
  name: string;
  brand?: string;
  availableQuantity: number;
  outOfStock: boolean;
  priceRupees: number;
  mrpRupees?: number;
  discountPercent?: number;
  position?: number;
  /** Names aren't unique (same product, different pack sizes) -- this is. */
  productVariantId?: string;
  packSize?: string;
  /** Dark store serving this item; one search can mix several. */
  storeId?: string;
  /** Paid placement (a `tagsV2` tag with tagType "SPONSORED", rendered as the "Ad" badge). */
  isSponsored: boolean;
}

/** Converts Zepto's raw per-card JSON into the shape this research cares about. Returns null for a card missing the fields that actually matter (no name, or no price) rather than guessing. */
export function parseCard(raw: ZeptoRawCard): ZeptoProduct | null {
  const data = raw.cardData;
  const name = data?.product?.name;
  if (!data || !name || data.discountedSellingPrice === undefined) return null;

  return {
    name,
    brand: data.product?.brand,
    availableQuantity: data.availableQuantity ?? 0,
    outOfStock: data.outOfStock ?? data.availableQuantity === 0,
    priceRupees: data.discountedSellingPrice / 100, // Zepto prices are in paise
    mrpRupees: data.mrp === undefined ? undefined : data.mrp / 100,
    discountPercent: data.discountPercent,
    position: raw.position,
    productVariantId: data.productVariant?.id,
    packSize: data.productVariant?.formattedPacksize,
    storeId: data.storeId,
    isSponsored: Object.values(data.meta?.tagsV2 ?? {}).some((tag) => tag?.tagType === 'SPONSORED'),
  };
}

export function parseCards(raw: ZeptoRawCard[]): ZeptoProduct[] {
  return raw.map(parseCard).filter((p): p is ZeptoProduct => p !== null);
}

interface ZeptoSearchResponse {
  layout?: {
    widgetName?: string;
    data?: { resolver?: { data?: { items?: { productResponse?: ZeptoRawCard['cardData']; position?: number }[] } } };
  }[];
  totalProductCount?: number;
  hasReachedEnd?: boolean;
}

/**
 * Pulls the search-result cards out of a `/user-search-service/api/v3/search`
 * response body. Results are split across `SEARCHED_PRODUCTS_<offset>`
 * widgets (3 items each) interleaved with filter/ad-banner/cross-sell
 * widgets -- only the SEARCHED_PRODUCTS ones are the ranked result grid.
 * Throws on a body with no `layout` at all: that's not a search response.
 */
export function extractCardsFromSearchResponse(response: ZeptoSearchResponse): {
  cards: ZeptoRawCard[];
  totalProductCount?: number;
  hasReachedEnd?: boolean;
} {
  if (!Array.isArray(response.layout)) throw new Error('Not a Zepto search response: no `layout` array');
  const cards = response.layout
    .filter((widget) => widget.widgetName?.startsWith('SEARCHED_PRODUCTS'))
    .flatMap((widget) => widget.data?.resolver?.data?.items ?? [])
    .map((item) => ({ cardData: item.productResponse, position: item.position }));
  return { cards, totalProductCount: response.totalProductCount, hasReachedEnd: response.hasReachedEnd };
}

/**
 * Finds the matching closing brace for the `{` at `openIndex`, respecting
 * string literals (so a `}` inside a quoted value doesn't end the object
 * early) and backslash-escaped quotes (`\"` doesn't end the string). This
 * is what the earlier regex-based extraction got wrong -- a regex can't
 * track arbitrary nesting depth, so it closed on the *first* unmatched `}`
 * it found, silently truncating any card with nested objects (which is
 * most of them). `text` is the raw, still-escaped payload as it appears in
 * the page's embedded script -- not valid JSON on its own yet.
 */
function findMatchingBrace(text: string, openIndex: number): number {
  let depth = 0;
  let inString = false;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      i++; // skip whatever's escaped, including \" and \\ -- never a boundary
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Pulls every `{"cardData": {...}, "position": N, ...}` wrapper object out
 * of the raw (still backslash-escaped) RSC payload text. Returns
 * `ZeptoRawCard[]` ready for `parseCards` -- this is the one function that
 * actually needs a real page's HTML to test end-to-end; everything above
 * it is pure-data and already covered by zepto-parse.test.ts's fixture.
 */
export function extractCardsFromRawPayload(escapedText: string): ZeptoRawCard[] {
  const cards: ZeptoRawCard[] = [];
  const marker = '\\"cardData\\":{';
  let searchFrom = 0;

  while (true) {
    const markerIndex = escapedText.indexOf(marker, searchFrom);
    if (markerIndex === -1) break;

    const cardDataOpenBrace = markerIndex + marker.length - 1; // the '{' itself
    const cardDataCloseBrace = findMatchingBrace(escapedText, cardDataOpenBrace);
    if (cardDataCloseBrace === -1) break; // malformed/truncated -- stop rather than loop forever

    const rawCardData = escapedText.slice(cardDataOpenBrace, cardDataCloseBrace + 1);
    const unescaped = rawCardData.replace(/\\"/g, '"').replace(/\\\\/g, '\\');

    // "position" is a sibling field on the wrapping object, right after
    // cardData's closing brace -- look in a small window, not the whole
    // rest of the document.
    const tail = escapedText.slice(cardDataCloseBrace, cardDataCloseBrace + 60);
    const positionMatch = tail.match(/\\"position\\":(\d+)/);

    try {
      cards.push({
        cardData: JSON.parse(unescaped),
        position: positionMatch ? Number(positionMatch[1]) : undefined,
      });
    } catch {
      // one malformed card shouldn't stop the rest from being extracted
    }

    searchFrom = cardDataCloseBrace + 1;
  }

  return cards;
}
