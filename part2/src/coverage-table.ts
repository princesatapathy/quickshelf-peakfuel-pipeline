import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS coverage (
    store_id TEXT NOT NULL,
    keyword TEXT NOT NULL,
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    last_success_day TEXT,
    last_updated_day TEXT NOT NULL,
    PRIMARY KEY (store_id, keyword)
  )
`;

export type CoverageOutcome = "success" | "failure";

export type Coverage = {
  consecutiveFailures: number;
  lastSuccessDay: string | null;
  lastUpdatedDay: string;
};

export function openCoverageTable(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);

  const getStatement = db.prepare(`
    SELECT consecutive_failures, last_success_day FROM coverage WHERE store_id = ? AND keyword = ?
  `);

  const upsertStatement = db.prepare(`
    INSERT INTO coverage (store_id, keyword, consecutive_failures, last_success_day, last_updated_day)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(store_id, keyword) DO UPDATE SET
      consecutive_failures = excluded.consecutive_failures,
      last_success_day = excluded.last_success_day,
      last_updated_day = excluded.last_updated_day
  `);

  const getCoverageStatement = db.prepare(`
    SELECT consecutive_failures, last_success_day, last_updated_day FROM coverage WHERE store_id = ? AND keyword = ?
  `);

  function applyOutcome(storeId: string, keyword: string, day: string, outcome: CoverageOutcome): void {
    const existing = getStatement.get(storeId, keyword) as { consecutive_failures: number; last_success_day: string | null } | undefined;

    const consecutiveFailures = outcome === "success" ? 0 : (existing?.consecutive_failures ?? 0) + 1;
    const lastSuccessDay = outcome === "success" ? day : existing?.last_success_day ?? null;

    upsertStatement.run(storeId, keyword, consecutiveFailures, lastSuccessDay, day);
  }

  return {
    recordOutcome: applyOutcome,

    // Recomputes the whole table from the full day-ordered history every call, so a rerun is idempotent.
    rebuildFromScratch(cellDayOutcomes: { storeId: string; keyword: string; day: string; outcome: CoverageOutcome }[]): void {
      db.exec("BEGIN");
      try {
        db.exec("DELETE FROM coverage");
        for (const entry of cellDayOutcomes) {
          applyOutcome(entry.storeId, entry.keyword, entry.day, entry.outcome);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    getCoverage(storeId: string, keyword: string): Coverage | null {
      const row = getCoverageStatement.get(storeId, keyword) as
        | { consecutive_failures: number; last_success_day: string | null; last_updated_day: string }
        | undefined;
      if (!row) return null;
      return {
        consecutiveFailures: row.consecutive_failures,
        lastSuccessDay: row.last_success_day,
        lastUpdatedDay: row.last_updated_day,
      };
    },

    close(): void {
      db.close();
    },
  };
}
