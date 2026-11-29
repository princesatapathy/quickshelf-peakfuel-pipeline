import { DatabaseSync } from "node:sqlite";
import { workCellKey, type WorkCell } from "./work-queue.ts";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS captures (
    store_id TEXT NOT NULL,
    keyword TEXT NOT NULL,
    day TEXT NOT NULL,
    page INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('success','dead','failed')),
    http_status INTEGER,
    failure_reason TEXT,
    has_next INTEGER,
    total INTEGER,
    raw_response TEXT,
    captured_at TEXT NOT NULL,
    PRIMARY KEY (store_id, keyword, day, page)
  )
`;

export type CaptureOutcome = WorkCell & {
  status: "success" | "dead" | "failed";
  httpStatus: number | null;
  failureReason: string | null;
  hasNext: boolean | null;
  total: number | null;
  rawResponse: string | null;
};

export function openCaptureStore(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);

  const insertStatement = db.prepare(`
    INSERT INTO captures
      (store_id, keyword, day, page, status, http_status, failure_reason, has_next, total, raw_response, captured_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(store_id, keyword, day, page) DO UPDATE SET
      status = excluded.status,
      http_status = excluded.http_status,
      failure_reason = excluded.failure_reason,
      has_next = excluded.has_next,
      total = excluded.total,
      raw_response = excluded.raw_response,
      captured_at = excluded.captured_at
    WHERE captures.status = 'failed'
  `);

  const skipSetStatement = db.prepare(`
    SELECT store_id, keyword, day, page FROM captures WHERE status IN ('success', 'dead')
  `);

  const pageOneTotalsStatement = db.prepare(`
    SELECT store_id, keyword, day, total FROM captures WHERE page = 1 AND status = 'success'
  `);

  const successRowsOrderedByDayStatement = db.prepare(`
    SELECT store_id, keyword, day, page, status, http_status, failure_reason, has_next, total, raw_response
    FROM captures WHERE status = 'success' ORDER BY day ASC
  `);

  const nonSuccessRowsOrderedByDayStatement = db.prepare(`
    SELECT store_id, keyword, day, page, status, http_status, failure_reason, has_next, total, raw_response
    FROM captures WHERE status IN ('dead', 'failed') ORDER BY day ASC
  `);

  const siblingRowsStatement = db.prepare(`
    SELECT store_id, keyword, day, page, status, http_status, failure_reason, has_next, total, raw_response
    FROM captures WHERE store_id = ? AND keyword = ? AND day = ?
  `);

  function rowToOutcome(row: {
    store_id: string;
    keyword: string;
    day: string;
    page: number;
    status: "success" | "dead" | "failed";
    http_status: number | null;
    failure_reason: string | null;
    has_next: number | null;
    total: number | null;
    raw_response: string | null;
  }): CaptureOutcome {
    return {
      storeId: row.store_id,
      keyword: row.keyword,
      day: row.day,
      page: row.page,
      status: row.status,
      httpStatus: row.http_status,
      failureReason: row.failure_reason,
      hasNext: row.has_next === null ? null : row.has_next === 1,
      total: row.total,
      rawResponse: row.raw_response,
    };
  }

  return {
    recordOutcome(outcome: CaptureOutcome): void {
      insertStatement.run(
        outcome.storeId,
        outcome.keyword,
        outcome.day,
        outcome.page,
        outcome.status,
        outcome.httpStatus,
        outcome.failureReason,
        outcome.hasNext === null ? null : outcome.hasNext ? 1 : 0,
        outcome.total,
        outcome.rawResponse,
        new Date().toISOString(),
      );
    },

    getSkipSet(): Set<string> {
      const rows = skipSetStatement.all() as { store_id: string; keyword: string; day: string; page: number }[];
      return new Set(rows.map((row) => workCellKey({ storeId: row.store_id, keyword: row.keyword, day: row.day, page: row.page })));
    },

    getPageOneTotals(): Map<string, number> {
      const rows = pageOneTotalsStatement.all() as { store_id: string; keyword: string; day: string; total: number }[];
      return new Map(
        rows.map((row) => [workCellKey({ storeId: row.store_id, keyword: row.keyword, day: row.day, page: 1 }), row.total]),
      );
    },

    getAllSuccessRowsOrderedByDay(): CaptureOutcome[] {
      return (successRowsOrderedByDayStatement.all() as Parameters<typeof rowToOutcome>[0][]).map(rowToOutcome);
    },

    getAllNonSuccessRowsOrderedByDay(): CaptureOutcome[] {
      return (nonSuccessRowsOrderedByDayStatement.all() as Parameters<typeof rowToOutcome>[0][]).map(rowToOutcome);
    },

    getSiblingRows(storeId: string, keyword: string, day: string): CaptureOutcome[] {
      return (siblingRowsStatement.all(storeId, keyword, day) as Parameters<typeof rowToOutcome>[0][]).map(rowToOutcome);
    },

    close(): void {
      db.close();
    },
  };
}
