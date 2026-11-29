import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchSearchPage } from "./quickshelf-client.ts";

test("200 response passes the body through verbatim", async () => {
  const body = { total: 3, has_next: false, results: [] };
  const fakeFetch = async (_url: string) => ({ status: 200, json: async () => body, headers: new Map() });

  const result = await fetchSearchPage(fakeFetch as any, "http://127.0.0.1:8765", { storeId: "S01", keyword: "oats", day: "2026-11-05", page: 1 });

  assert.deepEqual(result, { ok: true, status: 200, body });
});

test("429 surfaces retryAfterSeconds from the Retry-After header", async () => {
  const fakeFetch = async (_url: string) => ({ status: 429, json: async () => ({}), headers: new Map([["Retry-After", "7"]]) });

  const result = await fetchSearchPage(fakeFetch as any, "http://127.0.0.1:8765", { storeId: "S01", keyword: "oats", day: "2026-11-05", page: 1 });

  assert.deepEqual(result, { ok: false, status: 429, retryAfterSeconds: 7 });
});

test("non-200/429 status surfaces status only, body never read", async () => {
  let jsonCalled = false;
  const fakeFetch = async (_url: string) => ({
    status: 500,
    json: async () => { jsonCalled = true; return {}; },
    headers: new Map(),
  });

  const result = await fetchSearchPage(fakeFetch as any, "http://127.0.0.1:8765", { storeId: "S01", keyword: "oats", day: "2026-11-05", page: 1 });

  assert.deepEqual(result, { ok: false, status: 500 });
  assert.equal(jsonCalled, false);
});
