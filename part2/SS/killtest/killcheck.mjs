// usage: node --import tsx killcheck.mjs snapshot <db> <doneAtKill.json>
//        node --import tsx killcheck.mjs verify   <db> <doneAtKill.json> <run2.log>
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { derivePageCountFromTotal } from "../../src/work-queue.ts";

const [mode, dbPath, snapshotPath, logPath] = process.argv.slice(2);
const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare("SELECT store_id, keyword, day, page, status, total FROM captures").all();
const cellKey = (r) => `${r.store_id}|${r.keyword}|${r.day}|p${r.page}`;
const countByStatus = {};
for (const r of rows) countByStatus[r.status] = (countByStatus[r.status] ?? 0) + 1;
const doneCells = rows.filter((r) => r.status !== "failed").map(cellKey);

if (mode === "snapshot") {
  writeFileSync(snapshotPath, JSON.stringify(doneCells));
  console.log(`rows=${rows.length} done(success+dead)=${doneCells.length} ${JSON.stringify(countByStatus)}`);
} else {
  const doneAtKill = new Set(JSON.parse(readFileSync(snapshotPath, "utf8")));
  const log = readFileSync(logPath, "utf8");
  const fetched = [...log.matchAll(/\] ([^|\n]+\|[^|\n]+\|\d{4}-\d{2}-\d{2}\|p\d+) /g)].map((m) => m[1]);
  console.log("resume line from run 2:", log.split("\n").find((l) => l.includes("getSkipSet"))?.trim());
  console.log("done cells at the moment of the kill:", doneAtKill.size);
  console.log("per-cell fetch log lines in run 2:", fetched.length);
  console.log("already-done cells fetched again in run 2:", fetched.filter((k) => doneAtKill.has(k)).length);
  console.log("run 2 logged 'crawl run complete':", log.includes("crawl run complete"));

  const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const expectedPageOne = count("stores") * count("keywords") * 14;
  const have = new Set(rows.map(cellKey));
  const missingFollowUps = [];
  for (const r of rows.filter((r) => r.page === 1 && r.status === "success")) {
    for (let page = 2; page <= derivePageCountFromTotal(r.total); page++) {
      if (!have.has(cellKey({ ...r, page }))) missingFollowUps.push(cellKey({ ...r, page }));
    }
  }
  console.log(`page-1 cells present: ${rows.filter((r) => r.page === 1).length} of ${expectedPageOne}`);
  console.log("follow-up pages (2-3) missing:", missingFollowUps.length);
  console.log(`final rows=${rows.length} ${JSON.stringify(countByStatus)}`);
}
