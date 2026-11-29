import type { CitationRegistry, CitedRow, EntityVocabulary } from "./row-citation-registry.ts";
import { setsEqual } from "./row-citation-registry.ts";

export type CheckAFailureType =
  | "unresolved_citation"
  | "bare_number_fabrication"
  | "entity_mismatch"
  | "metric_label_mismatch";

export interface CheckAFailure {
  type: CheckAFailureType;
  detail: string;
}

export interface CheckAResult {
  passed: boolean;
  renderedText: string;
  failures: CheckAFailure[];
}

// The finite set of field labels the 6 tools can ever hand back, per the architect's
// frozen contracts (Chatlog.md's "row-citation-registry.ts / check-a.ts, revision 3").
// "sponsored"/"organic" visibility are BACKGROUND.md's own synonyms for
// rented/owned -- mapped onto the same canonical label, not a separate miss.
const METRIC_LABEL_CANDIDATES: Candidate[] = [
  { pattern: "owned visibility", canonicalValue: "owned visibility" },
  { pattern: "organic visibility", canonicalValue: "owned visibility" },
  { pattern: "rented visibility", canonicalValue: "rented visibility" },
  { pattern: "sponsored visibility", canonicalValue: "rented visibility" },
  { pattern: "price", canonicalValue: "price" },
  { pattern: "in stock", canonicalValue: "in stock" },
  { pattern: "sponsored", canonicalValue: "sponsored" },
  { pattern: "drop magnitude", canonicalValue: "drop magnitude" },
  { pattern: "cause", canonicalValue: "cause" },
  { pattern: "stock transition", canonicalValue: "stock transition" },
  { pattern: "event type", canonicalValue: "event type" },
  { pattern: "measured weight fraction", canonicalValue: "measured weight fraction" },
];

const TOKEN_PATTERN = /\[\[(r_\d+)\]\]/g;
const STORE_ID_PATTERN = /\bS\d+\b/g;
const PRODUCT_ID_PATTERN = /\bP\d+\b/g;
// Found live: a real model rendered dates in a markdown table using a Unicode
// non-breaking hyphen (U+2011), not an ASCII "-" -- the character class below
// covers that and the other common dash lookalikes, so a correctly-formed
// date doesn't get split into 3 separate "bare numbers."
const DASH_CHARS = "\\-\\u2010\\u2011\\u2012\\u2013";
const ISO_DATE_PATTERN = new RegExp(`\\b\\d{4}[${DASH_CHARS}]\\d{2}[${DASH_CHARS}]\\d{2}\\b`, "g");
// Slot/rank positions and page numbers are naturally numeral-shaped but aren't
// citable figures -- exempted the same way store/product ids and dates are.
// Covers the plural and range forms BACKGROUND.md's own language uses
// ("positions 1-8", "pages 2-3"), not just the singular ("position 3").
const POSITIONAL_NUMBER_PATTERN = /\b(?:position|page|slot|rank)s?\s+\d+(?:-\d+)?\b/gi;
const TOP_N_PATTERN = /\btop\s+\d+\b/gi;
const NUMERIC_CLAIM_PATTERN = /\d+(?:\.\d+)?%?/g;

type Span = [number, number];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchSpans(text: string, pattern: RegExp): Span[] {
  return [...text.matchAll(pattern)].map((match) => [match.index!, match.index! + match[0].length]);
}

// A bare number is exempt if it's inside a token, a store/product id, an ISO
// date, a positional reference, a "top N" phrase, or any vocabulary store name/
// alias (a name can itself contain digits, e.g. a real address-style name).
function collectProtectedSpans(text: string, vocabulary: EntityVocabulary): Span[] {
  const spans: Span[] = [
    ...matchSpans(text, TOKEN_PATTERN),
    ...matchSpans(text, STORE_ID_PATTERN),
    ...matchSpans(text, PRODUCT_ID_PATTERN),
    ...matchSpans(text, ISO_DATE_PATTERN),
    ...matchSpans(text, POSITIONAL_NUMBER_PATTERN),
    ...matchSpans(text, TOP_N_PATTERN),
  ];
  for (const store of vocabulary.stores) {
    const aliasNames = store.aliases.map((alias) => alias.name).filter((name): name is string => name !== undefined);
    for (const name of [store.name, ...aliasNames]) {
      if (name.length === 0) continue;
      spans.push(...matchSpans(text, new RegExp(`\\b${escapeRegExp(name)}\\b`, "gi")));
    }
  }
  return spans;
}

function isFullyProtected(start: number, end: number, spans: Span[]): boolean {
  return spans.some(([spanStart, spanEnd]) => spanStart <= start && end <= spanEnd);
}

// Any digit sequence that isn't inside a `[[r_N]]` token and isn't one of the
// allowed non-metric shapes above fails -- this is what makes "Gemini never writes
// a number the server didn't already produce" true for ALL numbers, not just the
// ones Gemini happens to tokenize.
function findBareNumberFabrications(text: string, vocabulary: EntityVocabulary): string[] {
  const protectedSpans = collectProtectedSpans(text, vocabulary);
  const fabrications: string[] = [];
  for (const match of text.matchAll(NUMERIC_CLAIM_PATTERN)) {
    const start = match.index!;
    const end = start + match[0].length;
    if (!isFullyProtected(start, end, protectedSpans)) {
      fabrications.push(match[0]);
    }
  }
  return fabrications;
}

function splitIntoClaims(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).filter((claim) => claim.length > 0);
}

interface Candidate {
  pattern: string;
  canonicalValue: string;
}

// Longest-match-first, word-boundary, non-overlapping -- so a store name that's a
// substring of a different, longer store name isn't double-counted, and a
// candidate like "cause" doesn't fire inside an unrelated word like "because".
function findLongestMatchesFirst(text: string, candidates: Candidate[]): Set<string> {
  const claimedRanges: Span[] = [];
  const found = new Set<string>();
  const sorted = [...candidates].sort((a, b) => b.pattern.length - a.pattern.length);

  for (const candidate of sorted) {
    if (candidate.pattern.length === 0) continue;
    const regex = new RegExp(`\\b${escapeRegExp(candidate.pattern)}\\b`, "gi");
    for (const match of text.matchAll(regex)) {
      const start = match.index!;
      const end = start + match[0].length;
      const overlapsClaimed = claimedRanges.some(([claimedStart, claimedEnd]) => start < claimedEnd && claimedStart < end);
      if (!overlapsClaimed) {
        claimedRanges.push([start, end]);
        found.add(candidate.canonicalValue);
      }
    }
  }
  return found;
}

interface MentionedEntities {
  stores: Set<string>;
  cities: Set<string>;
  keywords: Set<string>;
}

function mentionedVocabEntities(claimText: string, vocabulary: EntityVocabulary): MentionedEntities {
  const storeCandidates: Candidate[] = [];
  const cityNames = new Set<string>();
  for (const store of vocabulary.stores) {
    storeCandidates.push({ pattern: store.name, canonicalValue: store.storeId });
    storeCandidates.push({ pattern: store.storeId, canonicalValue: store.storeId });
    for (const alias of store.aliases) {
      storeCandidates.push({ pattern: alias.id, canonicalValue: store.storeId });
      if (alias.name !== undefined) {
        storeCandidates.push({ pattern: alias.name, canonicalValue: store.storeId });
      }
    }
    cityNames.add(store.city);
  }
  const cityCandidates: Candidate[] = [...cityNames].map((city) => ({ pattern: city, canonicalValue: city }));
  const keywordCandidates: Candidate[] = vocabulary.keywords.map((entry) => ({
    pattern: entry.keyword,
    canonicalValue: entry.keyword,
  }));

  return {
    stores: findLongestMatchesFirst(claimText, storeCandidates),
    cities: findLongestMatchesFirst(claimText, cityCandidates),
    keywords: findLongestMatchesFirst(claimText, keywordCandidates),
  };
}

function mentionedMetricLabels(claimText: string): Set<string> {
  return findLongestMatchesFirst(claimText, METRIC_LABEL_CANDIDATES);
}

function citedEntityValues(rows: CitedRow[], type: keyof MentionedEntities): Set<string> {
  const field = type === "stores" ? "storeId" : type === "cities" ? "city" : "keyword";
  const values = new Set<string>();
  for (const row of rows) {
    const value = row.entityFields[field];
    if (value !== undefined) values.add(value);
  }
  return values;
}

export function runCheckA(
  answerText: string,
  registry: CitationRegistry,
  vocabulary: EntityVocabulary,
): CheckAResult {
  const failures: CheckAFailure[] = [];
  const resolvedByToken = new Map<string, CitedRow>();

  for (const match of answerText.matchAll(TOKEN_PATTERN)) {
    const token = match[1];
    const row = registry.resolve(token);
    if (row === undefined) {
      failures.push({ type: "unresolved_citation", detail: token });
    } else {
      resolvedByToken.set(token, row);
    }
  }

  for (const fabrication of findBareNumberFabrications(answerText, vocabulary)) {
    failures.push({ type: "bare_number_fabrication", detail: fabrication });
  }

  for (const claim of splitIntoClaims(answerText)) {
    const citedRowsInClaim = [...claim.matchAll(TOKEN_PATTERN)]
      .map((match) => resolvedByToken.get(match[1]))
      .filter((row): row is CitedRow => row !== undefined);
    if (citedRowsInClaim.length === 0) continue;

    const mentionedEntities = mentionedVocabEntities(claim, vocabulary);
    for (const type of ["stores", "cities", "keywords"] as const) {
      const mentioned = mentionedEntities[type];
      if (mentioned.size === 0) continue;
      const cited = citedEntityValues(citedRowsInClaim, type);
      if (!setsEqual(mentioned, cited)) {
        failures.push({ type: "entity_mismatch", detail: `${type}: mentioned ${[...mentioned]}, cited ${[...cited]}` });
      }
    }

    const mentionedLabels = mentionedMetricLabels(claim);
    if (mentionedLabels.size > 0) {
      // Lowercased on both sides -- found live: real tool output capitalizes
      // labels ("Owned visibility"), but the closed METRIC_LABEL_CANDIDATES
      // vocabulary (and therefore every mentionedLabels value) is lowercase,
      // so an exact-case comparison here always mismatched in practice.
      const citedLabels = new Set(citedRowsInClaim.map((row) => row.label.toLowerCase()));
      if (!setsEqual(mentionedLabels, citedLabels)) {
        failures.push({
          type: "metric_label_mismatch",
          detail: `mentioned ${[...mentionedLabels]}, cited ${[...citedLabels]}`,
        });
      }
    }
  }

  const renderedText = answerText.replace(TOKEN_PATTERN, (full, token: string) => {
    const row = resolvedByToken.get(token);
    return row === undefined ? full : `${row.label}: ${row.display}`;
  });

  return { passed: failures.length === 0, renderedText, failures };
}
