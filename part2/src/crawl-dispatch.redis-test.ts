import { test } from "node:test";
import assert from "node:assert/strict";
import { createCrawlQueue, createCrawlWorker, enqueueCell, obliterateQueue, type ProcessCellResult } from "./crawl-dispatch.ts";
import type { WorkCell } from "./work-queue.ts";

const connection = { host: "127.0.0.1", port: 6379 };

function waitForSettled(worker: ReturnType<typeof createCrawlWorker>, jobId: string): Promise<"completed" | "failed"> {
  return new Promise((resolve) => {
    worker.on("completed", (job) => { if (job.id === jobId) resolve("completed"); });
    // BullMQ emits "failed" on every exhausted attempt, not only the terminal one —
    // a job still has retries left unless attemptsMade has reached its configured cap.
    worker.on("failed", (job) => {
      if (job?.id === jobId && job.attemptsMade >= (job.opts.attempts ?? 1)) resolve("failed");
    });
  });
}

test("duplicate enqueue of the same cell (same jobId) does not create a second job", async () => {
  const queue = createCrawlQueue(connection);
  await obliterateQueue(queue);
  const cell: WorkCell = { storeId: "S01", keyword: "protein bar", day: "2026-11-05", page: 1 };

  await enqueueCell(queue, cell);
  await enqueueCell(queue, cell);

  const counts = await queue.getJobCounts("waiting", "active", "completed", "failed", "delayed");
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(total, 1);

  await queue.close();
});

test("a job whose processor always reports retry is retried up to the attempts cap, then lands in failed", async () => {
  const queue = createCrawlQueue(connection);
  await obliterateQueue(queue);
  const cell: WorkCell = { storeId: "S02", keyword: "oats", day: "2026-11-05", page: 1 };

  let callCount = 0;
  const processCell = async (): Promise<ProcessCellResult> => {
    callCount += 1;
    return { outcome: "retry" };
  };
  const worker = createCrawlWorker(connection, processCell);
  const settled = waitForSettled(worker, cell.storeId + "|" + cell.keyword + "|" + cell.day + "|" + cell.page);

  await enqueueCell(queue, cell);
  const result = await settled;

  assert.equal(result, "failed");
  assert.equal(callCount, 3);

  await worker.close();
  await queue.close();
});

test("a job that reports retry twice then done on the third attempt completes normally", async () => {
  const queue = createCrawlQueue(connection);
  await obliterateQueue(queue);
  const cell: WorkCell = { storeId: "S03", keyword: "muesli", day: "2026-11-05", page: 1 };

  let callCount = 0;
  const processCell = async (): Promise<ProcessCellResult> => {
    callCount += 1;
    return callCount < 3 ? { outcome: "retry" } : { outcome: "done" };
  };
  const worker = createCrawlWorker(connection, processCell);
  const settled = waitForSettled(worker, cell.storeId + "|" + cell.keyword + "|" + cell.day + "|" + cell.page);

  await enqueueCell(queue, cell);
  const result = await settled;

  assert.equal(result, "completed");
  assert.equal(callCount, 3);

  await worker.close();
  await queue.close();
});

test("obliterateQueue empties a queue carrying leftover jobs from a prior run", async () => {
  const queue = createCrawlQueue(connection);
  await obliterateQueue(queue);
  await enqueueCell(queue, { storeId: "S04", keyword: "granola", day: "2026-11-05", page: 1 });
  await enqueueCell(queue, { storeId: "S05", keyword: "trail mix", day: "2026-11-05", page: 1 });

  await obliterateQueue(queue);

  const counts = await queue.getJobCounts("waiting", "active", "completed", "failed", "delayed");
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(total, 0);

  await queue.close();
});
