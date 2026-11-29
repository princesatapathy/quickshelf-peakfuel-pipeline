import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS ask_box_answer_cache (
    question_text TEXT NOT NULL,
    data_version TEXT NOT NULL,
    answer_json TEXT NOT NULL,
    cached_at TEXT NOT NULL,
    PRIMARY KEY (question_text, data_version)
  )
`;

export type CachedAnswer = {
  answerText: string;
  citedRowIds: string[];
  verificationLabel: string;
};

export function openAskBoxCache(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);

  const getStatement = db.prepare(`SELECT answer_json FROM ask_box_answer_cache WHERE question_text = ? AND data_version = ?`);
  const setStatement = db.prepare(`
    INSERT INTO ask_box_answer_cache (question_text, data_version, answer_json, cached_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(question_text, data_version) DO UPDATE SET answer_json = excluded.answer_json, cached_at = excluded.cached_at
  `);

  return {
    // Cheap and sufficient: promotePage() uses INSERT OR IGNORE, so an existing Tier B
    // row is never updated in place -- the row count only changes when genuinely new
    // data lands, which is exactly the "keyed per crawl-run" invalidation this needs.
    computeDataVersion(): string {
      // Prepared lazily -- `tier_b_pages` belongs to tier-b-store.ts's schema, and this
      // cache may be opened before that table exists (e.g. an empty test database).
      const row = db.prepare(`SELECT COUNT(*) as n FROM tier_b_pages`).get() as { n: number };
      return String(row.n);
    },

    get(questionText: string, dataVersion: string): CachedAnswer | null {
      const row = getStatement.get(questionText, dataVersion) as { answer_json: string } | undefined;
      return row ? (JSON.parse(row.answer_json) as CachedAnswer) : null;
    },

    set(questionText: string, dataVersion: string, answer: CachedAnswer): void {
      setStatement.run(questionText, dataVersion, JSON.stringify(answer), new Date().toISOString());
    },

    close(): void {
      db.close();
    },
  };
}
