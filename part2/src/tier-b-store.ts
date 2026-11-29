import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS tier_b_pages (
    store_id TEXT NOT NULL,
    keyword TEXT NOT NULL,
    day TEXT NOT NULL,
    page INTEGER NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('promoted','rejected')),
    reason TEXT,
    total INTEGER,
    has_next INTEGER,
    PRIMARY KEY (store_id, keyword, day, page)
  );

  CREATE TABLE IF NOT EXISTS tier_b_items (
    store_id TEXT NOT NULL,
    keyword TEXT NOT NULL,
    day TEXT NOT NULL,
    page INTEGER NOT NULL,
    position INTEGER NOT NULL,
    product_id TEXT NOT NULL,
    title TEXT NOT NULL,
    brand TEXT NOT NULL,
    price INTEGER NOT NULL,
    mrp INTEGER NOT NULL,
    in_stock INTEGER NOT NULL,
    sponsored INTEGER NOT NULL,
    PRIMARY KEY (store_id, keyword, day, page, position)
  );
`;

export type WorkCell = { storeId: string; keyword: string; day: string; page: number };

export type TierBItem = {
  position: number;
  productId: string;
  title: string;
  brand: string;
  price: number;
  mrp: number;
  inStock: boolean;
  sponsored: boolean;
};

export type TierBPageOutcome = "promoted" | "rejected";

export type TierBPage = WorkCell & {
  outcome: TierBPageOutcome;
  reason: string | null;
  total: number | null;
  hasNext: boolean | null;
};

export function openTierBStore(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);

  const insertPageStatement = db.prepare(`
    INSERT OR IGNORE INTO tier_b_pages (store_id, keyword, day, page, outcome, reason, total, has_next)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertItemStatement = db.prepare(`
    INSERT OR IGNORE INTO tier_b_items
      (store_id, keyword, day, page, position, product_id, title, brand, price, mrp, in_stock, sponsored)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const pageOutcomeStatement = db.prepare(`
    SELECT outcome FROM tier_b_pages WHERE store_id = ? AND keyword = ? AND day = ? AND page = ?
  `);

  const priceHistoryStatement = db.prepare(`
    SELECT i.price, p.day FROM tier_b_items i
    JOIN tier_b_pages p ON p.store_id = i.store_id AND p.keyword = i.keyword AND p.day = i.day AND p.page = i.page
    WHERE p.outcome = 'promoted' AND i.store_id = ? AND i.product_id = ? AND p.day < ?
    ORDER BY p.day ASC
  `);

  const mostRecentPromotedDayStatement = db.prepare(`
    SELECT day FROM tier_b_pages
    WHERE outcome = 'promoted' AND store_id = ? AND keyword = ? AND page = ? AND day < ?
    ORDER BY day DESC LIMIT 1
  `);

  const itemsForPageStatement = db.prepare(`
    SELECT position, product_id, title, brand, price, mrp, in_stock, sponsored FROM tier_b_items
    WHERE store_id = ? AND keyword = ? AND day = ? AND page = ?
    ORDER BY position ASC
  `);

  const promotedDaysForPageStatement = db.prepare(`
    SELECT day FROM tier_b_pages WHERE outcome = 'promoted' AND store_id = ? AND keyword = ? AND page = ? ORDER BY day ASC
  `);

  const allPageOutcomesStatement = db.prepare(`
    SELECT store_id, keyword, day, page, outcome FROM tier_b_pages ORDER BY day ASC
  `);

  const allPromotedPagesStatement = db.prepare(`
    SELECT store_id, keyword, day, page FROM tier_b_pages WHERE outcome = 'promoted' ORDER BY store_id, keyword, day, page
  `);

  const allItemsStatement = db.prepare(`
    SELECT store_id, keyword, day, page, position, product_id, title, brand, price, mrp, in_stock, sponsored
    FROM tier_b_items ORDER BY store_id, keyword, day, page, position
  `);

  function readItemsForDay(storeId: string, keyword: string, day: string, page: number): TierBItem[] {
    const rows = itemsForPageStatement.all(storeId, keyword, day, page) as {
      position: number;
      product_id: string;
      title: string;
      brand: string;
      price: number;
      mrp: number;
      in_stock: number;
      sponsored: number;
    }[];
    return rows.map((row) => ({
      position: row.position,
      productId: row.product_id,
      title: row.title,
      brand: row.brand,
      price: row.price,
      mrp: row.mrp,
      inStock: row.in_stock === 1,
      sponsored: row.sponsored === 1,
    }));
  }

  return {
    promotePage(pageRecord: TierBPage, items: TierBItem[]): void {
      db.exec("BEGIN");
      try {
        insertPageStatement.run(
          pageRecord.storeId,
          pageRecord.keyword,
          pageRecord.day,
          pageRecord.page,
          pageRecord.outcome,
          pageRecord.reason,
          pageRecord.total,
          pageRecord.hasNext === null ? null : pageRecord.hasNext ? 1 : 0,
        );
        for (const item of items) {
          insertItemStatement.run(
            pageRecord.storeId,
            pageRecord.keyword,
            pageRecord.day,
            pageRecord.page,
            item.position,
            item.productId,
            item.title,
            item.brand,
            item.price,
            item.mrp,
            item.inStock ? 1 : 0,
            item.sponsored ? 1 : 0,
          );
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    getPageOutcome(cell: WorkCell): TierBPageOutcome | null {
      const row = pageOutcomeStatement.get(cell.storeId, cell.keyword, cell.day, cell.page) as { outcome: TierBPageOutcome } | undefined;
      return row?.outcome ?? null;
    },

    getPriceHistory(storeId: string, productId: string, beforeDay: string): number[] {
      const rows = priceHistoryStatement.all(storeId, productId, beforeDay) as { price: number }[];
      return rows.map((row) => row.price);
    },

    getMostRecentPromotedBatch(storeId: string, keyword: string, page: number, beforeDay: string): TierBItem[] | null {
      const dayRow = mostRecentPromotedDayStatement.get(storeId, keyword, page, beforeDay) as { day: string } | undefined;
      if (!dayRow) return null;
      return readItemsForDay(storeId, keyword, dayRow.day, page);
    },

    getPromotedPageHistory(storeId: string, keyword: string, page: number): { day: string; items: TierBItem[] }[] {
      const dayRows = promotedDaysForPageStatement.all(storeId, keyword, page) as { day: string }[];
      return dayRows.map((row) => ({ day: row.day, items: readItemsForDay(storeId, keyword, row.day, page) }));
    },

    getAllPageOutcomes(): { storeId: string; keyword: string; day: string; page: number; outcome: TierBPageOutcome }[] {
      const rows = allPageOutcomesStatement.all() as { store_id: string; keyword: string; day: string; page: number; outcome: TierBPageOutcome }[];
      return rows.map((row) => ({ storeId: row.store_id, keyword: row.keyword, day: row.day, page: row.page, outcome: row.outcome }));
    },

    // Bulk read for callers (report-data.ts) that would otherwise re-query per cell in nested
    // loops -- one query for every promoted page, one for every item, joined in memory.
    getAllPromotedPages(): { storeId: string; keyword: string; day: string; page: number; items: TierBItem[] }[] {
      const pageRows = allPromotedPagesStatement.all() as { store_id: string; keyword: string; day: string; page: number }[];
      const itemRows = allItemsStatement.all() as {
        store_id: string;
        keyword: string;
        day: string;
        page: number;
        position: number;
        product_id: string;
        title: string;
        brand: string;
        price: number;
        mrp: number;
        in_stock: number;
        sponsored: number;
      }[];

      const itemsByPageKey = new Map<string, TierBItem[]>();
      for (const row of itemRows) {
        const key = `${row.store_id}|${row.keyword}|${row.day}|${row.page}`;
        const items = itemsByPageKey.get(key) ?? [];
        items.push({
          position: row.position,
          productId: row.product_id,
          title: row.title,
          brand: row.brand,
          price: row.price,
          mrp: row.mrp,
          inStock: row.in_stock === 1,
          sponsored: row.sponsored === 1,
        });
        itemsByPageKey.set(key, items);
      }

      return pageRows.map((row) => ({
        storeId: row.store_id,
        keyword: row.keyword,
        day: row.day,
        page: row.page,
        items: itemsByPageKey.get(`${row.store_id}|${row.keyword}|${row.day}|${row.page}`) ?? [],
      }));
    },

    close(): void {
      db.close();
    },
  };
}
