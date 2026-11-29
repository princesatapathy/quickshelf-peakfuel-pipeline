import { setTimeout as sleepMs } from "node:timers/promises";
import Redis from "ioredis";
import { openCaptureStore } from "./capture-store.ts";
import { createCrawlQueue, createCrawlWorker, enqueueCell, obliterateQueue } from "./crawl-dispatch.ts";
import { classifyOutcome } from "./failure-classifier.ts";
import { parseQuickshelfSearchResponse } from "./quickshelf-parser.ts";
import { fetchSearchPage } from "./quickshelf-client.ts";
import { createTokenBucket } from "./rate-limiter.ts";
import { openReferenceDataStore } from "./reference-data.ts";
import { shouldRetry } from "./retry-policy.ts";
import { buildWorkQueue, derivePageCountFromTotal, workCellKey, type WorkCell } from "./work-queue.ts";

const BASE_URL = process.env.QUICKSHELF_BASE_URL ?? "http://127.0.0.1:8765";
const DB_PATH = process.env.CAPTURES_DB_PATH ?? "captures.db";
const REDIS_CONNECTION = { host: "127.0.0.1", port: 6379 };
const WORKER_CONCURRENCY = 8;

const DAYS = Array.from({ length: 14 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);

function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

async function assertHealthy(): Promise<void> {
  const response = await fetch(`${BASE_URL}/health`);
  if (!response.ok) throw new Error(`QuickShelf /health unreachable: HTTP ${response.status}`);
}

async function assertRedisReachable(): Promise<void> {
  const redis = new Redis({ ...REDIS_CONNECTION, retryStrategy: () => null, connectTimeout: 2000 });
  try {
    await redis.ping();
  } catch (error) {
    throw new Error(
      `Redis unreachable at ${REDIS_CONNECTION.host}:${REDIS_CONNECTION.port} — start it with: docker run -p 6379:6379 redis`,
      { cause: error },
    );
  } finally {
    redis.disconnect();
  }
}

// A 429 right at startup (e.g. a kill+restart landing while the token bucket
// is still cooling down) must not crash with "Cannot read properties of
// undefined (reading 'map')" from parsing a rate-limit body as the real
// payload -- check status, retry on 429, fail fast with a clear error on
// anything else.
async function fetchJsonWithRetry<T>(url: string): Promise<T> {
  for (;;) {
    const response = await fetch(url);
    if (response.ok) return (await response.json()) as T;
    if (response.status === 429) {
      const retryAfterRaw = response.headers.get("Retry-After");
      const retryAfterSeconds = retryAfterRaw !== null && !Number.isNaN(Number(retryAfterRaw)) ? Number(retryAfterRaw) : 1;
      log(`startup fetch ${url} rate_limited, sleeping ${retryAfterSeconds}s`);
      await sleepMs(retryAfterSeconds * 1000);
      continue;
    }
    throw new Error(`startup fetch ${url} failed: HTTP ${response.status}`);
  }
}

async function fetchStores(): Promise<{ storeId: string; name: string; city: string; lat: number; lng: number }[]> {
  const body = await fetchJsonWithRetry<{ stores: { store_id: string; name: string; city: string; lat: number; lng: number }[] }>(
    `${BASE_URL}/v1/stores`,
  );
  return body.stores.map((s) => ({ storeId: s.store_id, name: s.name, city: s.city, lat: s.lat, lng: s.lng }));
}

async function fetchKeywordsWithVolume(): Promise<{ keyword: string; monthlySearches: number }[]> {
  const body = await fetchJsonWithRetry<{ keywords: { keyword: string; monthly_searches: number }[] }>(`${BASE_URL}/v1/keywords`);
  return body.keywords.map((k) => ({ keyword: k.keyword, monthlySearches: k.monthly_searches }));
}

async function main(): Promise<void> {
  log(`crawler-main starting, pid=${process.pid}`);

  await assertHealthy();
  log("health check passed");

  await assertRedisReachable();
  log("redis reachable");

  const storeRefs = await fetchStores();
  const keywordRefs = await fetchKeywordsWithVolume();
  const storeIds = storeRefs.map((s) => s.storeId);
  const keywords = keywordRefs.map((k) => k.keyword);
  log(`grid dimensions: ${storeIds.length} stores x ${keywords.length} keywords x ${DAYS.length} days`);

  const referenceStore = openReferenceDataStore(DB_PATH);
  referenceStore.saveStores(storeRefs);
  referenceStore.saveKeywords(keywordRefs);
  referenceStore.close();
  log("reference data (store city/lat/lng, keyword monthly_searches) saved");

  const store = openCaptureStore(DB_PATH);
  const skipSet = store.getSkipSet();
  const pageOneTotals = store.getPageOneTotals();
  log(`getSkipSet(): ${skipSet.size} cells already done (resuming fresh from SQLite, never from Redis)`);

  const fullGrid: WorkCell[] = [];
  for (const storeId of storeIds) {
    for (const keyword of keywords) {
      for (const day of DAYS) {
        fullGrid.push({ storeId, keyword, day, page: 1 });
        const pageOneKey = workCellKey({ storeId, keyword, day, page: 1 });
        const knownTotal = pageOneTotals.get(pageOneKey);
        if (knownTotal !== undefined) {
          const pageCount = derivePageCountFromTotal(knownTotal);
          for (let page = 2; page <= pageCount; page++) {
            fullGrid.push({ storeId, keyword, day, page });
          }
        }
      }
    }
  }

  const workQueueCells = buildWorkQueue(fullGrid, skipSet);
  log(`work queue: ${workQueueCells.length} cells to enqueue (${fullGrid.length} in grid so far, more follow-up pages discovered as page-1 fetches complete)`);

  const queue = createCrawlQueue(REDIS_CONNECTION);
  await obliterateQueue(queue);
  log("obliterated queue (startup state wipe — Redis is disposable dispatch, SQLite is the only source of truth)");

  const rateLimiter = createTokenBucket(12, 12, Date.now, (ms) => sleepMs(ms));
  const enqueuedFollowUps = new Set<string>();

  let totalEnqueued = 0;
  async function enqueueAndCount(cell: WorkCell): Promise<void> {
    totalEnqueued += 1;
    await enqueueCell(queue, cell);
  }

  async function processCell(cell: WorkCell, attemptsMade: number): Promise<{ outcome: "done" | "retry" }> {
    for (;;) {
      await rateLimiter.acquire();

      // A network error (connection reset, DNS blip) or a parser exception on
      // a malformed body used to propagate straight out of this function --
      // BullMQ still counted the job settled (its retry wraps `processCell`
      // itself, not individual awaits inside it), so the cell silently never
      // got an SQLite outcome row at all and getSkipSet() would re-fetch it
      // forever on every resume. Catch here and record a real "failed" row
      // so it goes through the same retry/dead classification as any other
      // failure.
      let response: Awaited<ReturnType<typeof fetchSearchPage>>;
      let parsed: ReturnType<typeof parseQuickshelfSearchResponse> | undefined;
      try {
        response = await fetchSearchPage(fetch, BASE_URL, cell);
        if (response.ok) parsed = parseQuickshelfSearchResponse(response.body);
      } catch (error) {
        store.recordOutcome({ ...cell, status: "failed", httpStatus: null, failureReason: "exception", hasNext: null, total: null, rawResponse: null });
        log(`${cell.storeId}|${cell.keyword}|${cell.day}|p${cell.page} exception attemptsMade=${attemptsMade} ${String(error)}`);
        return shouldRetry("retry", attemptsMade) ? { outcome: "retry" } : { outcome: "done" };
      }

      if (response.ok && parsed !== undefined) {
        if (!parsed.isSoftFailure) {
          store.recordOutcome({
            ...cell,
            status: "success",
            httpStatus: 200,
            failureReason: null,
            hasNext: parsed.hasNext,
            total: parsed.total,
            rawResponse: JSON.stringify(response.body),
          });
          log(`${cell.storeId}|${cell.keyword}|${cell.day}|p${cell.page} success total=${parsed.total}`);

          if (cell.page === 1) {
            const pageCount = derivePageCountFromTotal(parsed.total);
            for (let page = 2; page <= pageCount; page++) {
              const followUp = { ...cell, page };
              const key = workCellKey(followUp);
              if (!skipSet.has(key) && !enqueuedFollowUps.has(key)) {
                enqueuedFollowUps.add(key);
                await enqueueAndCount(followUp);
              }
            }
          }
          return { outcome: "done" };
        }

        store.recordOutcome({ ...cell, status: "failed", httpStatus: 200, failureReason: "soft_failure", hasNext: null, total: null, rawResponse: null });
        const classified = classifyOutcome({ httpStatus: 200, day: cell.day, storeId: cell.storeId, page: cell.page, isSoftFailure: true });
        log(`${cell.storeId}|${cell.keyword}|${cell.day}|p${cell.page} soft_failure attemptsMade=${attemptsMade}`);
        return shouldRetry(classified, attemptsMade) ? { outcome: "retry" } : { outcome: "done" };
      }

      if (!response.ok && "retryAfterSeconds" in response) {
        log(`${cell.storeId}|${cell.keyword}|${cell.day}|p${cell.page} rate_limited sleeping ${response.retryAfterSeconds}s (not counted as an attempt)`);
        await sleepMs(response.retryAfterSeconds * 1000);
        continue;
      }

      const classified = classifyOutcome({ httpStatus: response.status, day: cell.day, storeId: cell.storeId, page: cell.page, isSoftFailure: false });

      if (classified === "dead") {
        store.recordOutcome({ ...cell, status: "dead", httpStatus: response.status, failureReason: "deterministic_dead", hasNext: null, total: null, rawResponse: null });
        log(`${cell.storeId}|${cell.keyword}|${cell.day}|p${cell.page} dead http=${response.status}`);
        return { outcome: "done" };
      }

      store.recordOutcome({
        ...cell,
        status: "failed",
        httpStatus: response.status,
        failureReason: classified === "fail_fast" ? "fail_fast" : "retryable_error",
        hasNext: null,
        total: null,
        rawResponse: null,
      });
      log(`${cell.storeId}|${cell.keyword}|${cell.day}|p${cell.page} ${classified} http=${response.status} attemptsMade=${attemptsMade}`);
      return shouldRetry(classified, attemptsMade) ? { outcome: "retry" } : { outcome: "done" };
    }
  }

  const worker = createCrawlWorker(REDIS_CONNECTION, processCell, WORKER_CONCURRENCY);

  let settledCount = 0;
  let initialEnqueueDone = false;
  let resolveAllSettled!: () => void;
  const allSettled = new Promise<void>((resolve) => {
    resolveAllSettled = resolve;
    const onSettle = () => {
      settledCount += 1;
      if (initialEnqueueDone && settledCount >= totalEnqueued) resolve();
    };
    worker.on("completed", onSettle);
    worker.on("failed", (job) => {
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) onSettle();
    });
  });

  for (const cell of workQueueCells) {
    await enqueueAndCount(cell);
  }
  log(`enqueued ${workQueueCells.length} initial cells (follow-up pages are enqueued dynamically as page-1 totals are discovered)`);
  initialEnqueueDone = true;
  if (settledCount >= totalEnqueued) resolveAllSettled();

  if (totalEnqueued > 0) await allSettled;

  log("crawl run complete, closing");
  await worker.close();
  await queue.close();
  store.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
