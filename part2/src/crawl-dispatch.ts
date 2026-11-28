import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { RETRY_ATTEMPT_CAP } from "./retry-policy.ts";
import { workCellKey, type WorkCell } from "./work-queue.ts";

export const CRAWL_QUEUE_NAME = "quickshelf-crawl";

export function createCrawlQueue(connection: ConnectionOptions): Queue<WorkCell> {
  return new Queue<WorkCell>(CRAWL_QUEUE_NAME, { connection });
}

export async function enqueueCell(queue: Queue<WorkCell>, cell: WorkCell): Promise<void> {
  await queue.add("fetch-page", cell, {
    jobId: workCellKey(cell),
    attempts: RETRY_ATTEMPT_CAP,
    backoff: { type: "fixed", delay: 0 },
    removeOnComplete: true,
    removeOnFail: true,
  });
}

export type ProcessCellResult = { outcome: "done" } | { outcome: "retry" };

export function createCrawlWorker(
  connection: ConnectionOptions,
  processCell: (cell: WorkCell, attemptsMade: number) => Promise<ProcessCellResult>,
  concurrency = 1,
): Worker<WorkCell> {
  return new Worker<WorkCell>(
    CRAWL_QUEUE_NAME,
    async (job: Job<WorkCell>) => {
      const result = await processCell(job.data, job.attemptsMade);
      if (result.outcome === "retry") throw new Error("retry");
    },
    { connection, concurrency },
  );
}

export async function obliterateQueue(queue: Queue<WorkCell>): Promise<void> {
  await queue.obliterate({ force: true });
}
