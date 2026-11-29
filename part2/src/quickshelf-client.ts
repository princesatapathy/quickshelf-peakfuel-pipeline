export type FetchLike = (url: string) => Promise<{
  status: number;
  json: () => Promise<unknown>;
  headers: { get(name: string): string | null } | Map<string, string>;
}>;

export type SearchPageResult =
  | { ok: true; status: 200; body: unknown }
  | { ok: false; status: 429; retryAfterSeconds: number }
  | { ok: false; status: number };

function readHeader(headers: { get(name: string): string | null } | Map<string, string>, name: string): string | null {
  if (headers instanceof Map) return headers.get(name) ?? null;
  return headers.get(name);
}

// architecture.md documents a request should take well under this; a stalled
// connection with no timeout would otherwise hang a worker slot forever and
// block crawl completion (a real finding, not theoretical -- nothing else in
// this call chain bounds it).
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export async function fetchSearchPage(
  fetchImpl: FetchLike,
  baseUrl: string,
  params: { storeId: string; keyword: string; day: string; page: number },
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<SearchPageResult> {
  const url = new URL("/v1/search", baseUrl);
  url.searchParams.set("store", params.storeId);
  url.searchParams.set("keyword", params.keyword);
  url.searchParams.set("day", params.day);
  url.searchParams.set("page", String(params.page));

  let timeoutHandle: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error(`fetchSearchPage timed out after ${timeoutMs}ms: ${url.toString()}`)), timeoutMs);
  });
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await Promise.race([fetchImpl(url.toString()), timeout]);
  } finally {
    clearTimeout(timeoutHandle!);
  }

  if (response.status === 200) {
    return { ok: true, status: 200, body: await response.json() };
  }

  if (response.status === 429) {
    const retryAfterRaw = readHeader(response.headers, "Retry-After");
    const retryAfterSeconds = retryAfterRaw !== null && !Number.isNaN(Number(retryAfterRaw)) ? Number(retryAfterRaw) : 1;
    return { ok: false, status: 429, retryAfterSeconds };
  }

  return { ok: false, status: response.status };
}
