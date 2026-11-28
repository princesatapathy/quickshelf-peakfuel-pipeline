import { test } from "node:test";
import assert from "node:assert/strict";
import { createTokenBucket } from "./rate-limiter.ts";

test("first `capacity` calls to acquire() resolve immediately with no sleep() call", async () => {
  let now = 0;
  const clock = () => now;
  let sleepCalls = 0;
  const sleep = async (_ms: number) => { sleepCalls += 1; };

  const bucket = createTokenBucket(12, 12, clock, sleep);
  for (let i = 0; i < 12; i++) {
    await bucket.acquire();
  }

  assert.equal(sleepCalls, 0);
});

test("the 13th call sleeps for the correct delay for one token at the configured refill rate", async () => {
  let now = 0;
  const clock = () => now;
  const sleepDelays: number[] = [];
  const sleep = async (ms: number) => { sleepDelays.push(ms); };

  const bucket = createTokenBucket(12, 12, clock, sleep);
  for (let i = 0; i < 12; i++) {
    await bucket.acquire();
  }
  await bucket.acquire();

  assert.equal(sleepDelays.length, 1);
  assert.ok(Math.abs(sleepDelays[0] - 1000 / 12) < 1e-6, `expected ~83.33ms, got ${sleepDelays[0]}`);
});

test("concurrent acquire() calls past burst capacity queue for distinct, correctly-spaced delays, not the same delay", async () => {
  let now = 0;
  const clock = () => now;
  const sleepDelays: number[] = [];
  const sleep = async (ms: number) => { sleepDelays.push(ms); };

  const bucket = createTokenBucket(12, 12, clock, sleep);
  await Promise.all(Array.from({ length: 14 }, () => bucket.acquire()));

  assert.equal(sleepDelays.length, 2);
  const sorted = [...sleepDelays].sort((a, b) => a - b);
  assert.ok(Math.abs(sorted[0] - 1000 / 12) < 1e-6, `expected ~83.33ms, got ${sorted[0]}`);
  assert.ok(Math.abs(sorted[1] - 2000 / 12) < 1e-6, `expected ~166.67ms, got ${sorted[1]}`);
});

test("advancing the fake clock to refill a token lets the next acquire() resolve without sleeping", async () => {
  let now = 0;
  const clock = () => now;
  let sleepCalls = 0;
  const sleep = async (_ms: number) => { sleepCalls += 1; };

  const bucket = createTokenBucket(12, 12, clock, sleep);
  for (let i = 0; i < 12; i++) {
    await bucket.acquire();
  }

  now += 1000 / 12;
  await bucket.acquire();

  assert.equal(sleepCalls, 0);
});
