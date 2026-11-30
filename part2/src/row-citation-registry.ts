// The shared substrate Check A and Check B both read from. Every one of the 6
// read-only tools mints its returned figures into this before either model sees
// them, so Gemini only ever writes `[[r_N]]` tokens into its answer, never a raw
// number -- see Chatlog.md's "row-citation-registry.ts" entries for the full design.

export type MetricKey = {
  metric: string;
  storeId?: string;
  city?: string;
  keyword?: string;
  productId?: string;
  day?: string;
  dayRange?: { from: string; to: string };
  channel?: "organic" | "sponsored";
};

// A discriminated union, not `number | null` -- collapsing "measured as zero" and
// "never measured" into the same null would reopen exactly the bug BACKGROUND.md:28
// ("never show it as zero") exists to prevent.
export type CitedValue =
  | { kind: "number"; value: number }
  | { kind: "categorical"; value: string | boolean }
  | { kind: "not_measured" };

export interface EntityFields {
  storeId?: string;
  city?: string;
  keyword?: string;
  productId?: string;
}

export interface CitedRow {
  label: string;
  display: string;
  metricKey: MetricKey;
  value: CitedValue;
  entityFields: EntityFields;
}

export interface StoreAlias {
  id: string;
  name?: string;
}

export interface EntityVocabulary {
  stores: { storeId: string; name: string; city: string; aliases: StoreAlias[] }[];
  keywords: { keyword: string }[];
  days: string[]; // YYYY-MM-DD, ascending; the dataset's actual promoted day range
}

export interface CitationRegistry {
  mint(row: CitedRow): string;
  resolve(token: string): CitedRow | undefined;
}

export function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

// Resolves a canonical store id, a known alias id, or a store's own name to its
// canonical store id. Falls back to the input unchanged if nothing matches -- an
// unrecognized id is neither corrected nor silently dropped.
export function canonicalizeStoreId(id: string, vocabulary: EntityVocabulary): string {
  const lowerId = id.toLowerCase();
  const match = vocabulary.stores.find(
    (store) =>
      store.storeId === id ||
      store.name.toLowerCase() === lowerId ||
      store.aliases.some((alias) => alias.id === id || alias.name?.toLowerCase() === lowerId),
  );
  return match ? match.storeId : id;
}

export function createCitationRegistry(): CitationRegistry {
  const rowsByToken = new Map<string, CitedRow>();
  let nextTokenNumber = 1;

  return {
    mint(row: CitedRow): string {
      const token = `r_${nextTokenNumber}`;
      nextTokenNumber += 1;
      rowsByToken.set(token, row);
      return token;
    },
    resolve(token: string): CitedRow | undefined {
      return rowsByToken.get(token);
    },
  };
}
