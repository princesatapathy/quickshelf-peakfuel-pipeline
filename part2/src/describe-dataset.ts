import { openReferenceDataStore } from "./reference-data.ts";
import { dedupeStoresByLocation } from "./visibility-metrics.ts";
import type { EntityVocabulary } from "./row-citation-registry.ts";

export function describeDataset(dbPath: string): EntityVocabulary {
  const referenceStore = openReferenceDataStore(dbPath);
  const stores = referenceStore.getStores();
  const keywords = referenceStore.getKeywords();
  referenceStore.close();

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
  };
}
