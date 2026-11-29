import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS stores (
    store_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS keywords (
    keyword TEXT PRIMARY KEY,
    monthly_searches INTEGER NOT NULL
  );
`;

export type StoreReference = { storeId: string; name: string; city: string; lat: number; lng: number };
export type KeywordReference = { keyword: string; monthlySearches: number };

export function openReferenceDataStore(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);

  const upsertStoreStatement = db.prepare(`
    INSERT INTO stores (store_id, name, city, lat, lng) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(store_id) DO UPDATE SET name = excluded.name, city = excluded.city, lat = excluded.lat, lng = excluded.lng
  `);
  const upsertKeywordStatement = db.prepare(`
    INSERT INTO keywords (keyword, monthly_searches) VALUES (?, ?)
    ON CONFLICT(keyword) DO UPDATE SET monthly_searches = excluded.monthly_searches
  `);
  const allStoresStatement = db.prepare(`SELECT store_id, name, city, lat, lng FROM stores ORDER BY store_id`);
  const allKeywordsStatement = db.prepare(`SELECT keyword, monthly_searches FROM keywords`);

  return {
    saveStores(stores: StoreReference[]): void {
      for (const s of stores) upsertStoreStatement.run(s.storeId, s.name, s.city, s.lat, s.lng);
    },
    saveKeywords(keywords: KeywordReference[]): void {
      for (const k of keywords) upsertKeywordStatement.run(k.keyword, k.monthlySearches);
    },
    getStores(): StoreReference[] {
      const rows = allStoresStatement.all() as { store_id: string; name: string; city: string; lat: number; lng: number }[];
      return rows.map((r) => ({ storeId: r.store_id, name: r.name, city: r.city, lat: r.lat, lng: r.lng }));
    },
    getKeywords(): KeywordReference[] {
      const rows = allKeywordsStatement.all() as { keyword: string; monthly_searches: number }[];
      return rows.map((r) => ({ keyword: r.keyword, monthlySearches: r.monthly_searches }));
    },
    close(): void {
      db.close();
    },
  };
}
