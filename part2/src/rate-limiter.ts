export type TokenBucket = { acquire(): Promise<void> };

export function createTokenBucket(
  capacity: number,
  refillPerSecond: number,
  clock: () => number,
  sleep: (ms: number) => Promise<void>,
): TokenBucket {
  let tokens = capacity;
  let lastRefillAtMs = clock();

  return {
    async acquire(): Promise<void> {
      const now = clock();
      tokens = Math.min(capacity, tokens + ((now - lastRefillAtMs) / 1000) * refillPerSecond);
      lastRefillAtMs = now;

      tokens -= 1;
      if (tokens < 0) {
        const msToWait = (-tokens / refillPerSecond) * 1000;
        await sleep(msToWait);
      }
    },
  };
}
