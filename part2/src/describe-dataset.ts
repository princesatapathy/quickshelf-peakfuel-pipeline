import { DatabaseSync } from "node:sqlite";
import { openReferenceDataStore, type KeywordReference, type StoreReference } from "./reference-data.ts";
import { dedupeStoresByLocation } from "./visibility-metrics.ts";
import type { EntityVocabulary } from "./row-citation-registry.ts";

// The dataset is a fixed historical window, not live -- "today"/"this week"
// only mean something once the model knows which days actually exist. The
// days array is what lets the system prompt anchor those phrases to the
// dataset's own latest day instead of the real calendar date (a real wrong
// answer, found live: "this week" against today's real date matched none of
// the dataset's days, so the model reported no data at all).
function getPromotedDays(dbPath: string): string[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return (db.prepare(`SELECT DISTINCT day FROM tier_b_pages WHERE outcome = 'promoted' ORDER BY day ASC`).all() as { day: string }[]).map(
      (r) => r.day,
    );
  } catch {
    return []; // no promote run yet -- no days exist, not an error
  } finally {
    db.close();
  }
}

// Pure shape-building: no DB, no I/O. Takes already-fetched raw rows and assembles the
// EntityVocabulary (dedupe same-location stores into aliases, pass keywords/days through).
export function buildEntityVocabulary(stores: StoreReference[], keywords: KeywordReference[], days: string[]): EntityVocabulary {
  const canonicalByStoreId = dedupeStoresByLocation(stores);
  const aliasesByCanonicalId = new Map<string, string[]>();
  for (const store of stores) {
    const canonicalId = canonicalByStoreId.get(store.storeId)!;
    if (canonicalId === store.storeId) continue;
    const aliases = aliasesByCanonicalId.get(canonicalId) ?? [];
    aliases.push(store.storeId);
    aliasesByCanonicalId.set(canonicalId, aliases);
  }

  const physicalStores = stores.filter((s) => canonicalByStoreId.get(s.storeId) === s.storeId);

  return {
    stores: physicalStores.map((s) => ({
      storeId: s.storeId,
      name: s.name,
      city: s.city,
      aliases: (aliasesByCanonicalId.get(s.storeId) ?? []).map((id) => ({ id })),
    })),
    keywords: keywords.map((k) => ({ keyword: k.keyword })),
    days,
  };
}

export function describeDataset(dbPath: string): EntityVocabulary {
  const referenceStore = openReferenceDataStore(dbPath);
  const stores = referenceStore.getStores();
  const keywords = referenceStore.getKeywords();
  referenceStore.close();
  const days = getPromotedDays(dbPath);

  return buildEntityVocabulary(stores, keywords, days);
}
