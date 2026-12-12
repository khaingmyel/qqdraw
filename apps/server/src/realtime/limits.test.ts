import { describe, expect, test } from "bun:test";
import { SocketBudget, TokenBucket } from "./limits";

describe("TokenBucket", () => {
  test("allows a burst up to capacity and then refuses", () => {
    const bucket = new TokenBucket({
      capacity: 3,
      refillPerSecond: 1,
      now: () => 0,
    });

    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });

  test("refills with time, and never past capacity", () => {
    let now = 0;
    const bucket = new TokenBucket({
      capacity: 2,
      refillPerSecond: 1,
      now: () => now,
    });

    bucket.take(2);
    expect(bucket.take()).toBe(false);

    now = 1_000;
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);

    // A long quiet spell does not bank more than the bucket holds.
    now = 60_000;
    expect(bucket.take(2)).toBe(true);
    expect(bucket.take()).toBe(false);
  });

  test("a request larger than capacity is always refused", () => {
    const bucket = new TokenBucket({
      capacity: 10,
      refillPerSecond: 100,
      now: () => 0,
    });

    expect(bucket.take(11)).toBe(false);
    // Refused without spending, so the bucket is still full.
    expect(bucket.take(10)).toBe(true);
  });
});

describe("SocketBudget", () => {
  test("a large frame does not also cost a message", () => {
    const now = 0;
    const messages = new TokenBucket({
      capacity: 1,
      refillPerSecond: 1,
      now: () => now,
    });
    const bytes = new TokenBucket({
      capacity: 10,
      refillPerSecond: 1,
      now: () => now,
    });
    const budget = new SocketBudget({ messages, bytes, now: () => now });

    // Too big for the byte budget: refused, and the message token is returned.
    expect(budget.take(100)).toBe(false);
    expect(budget.take(5)).toBe(true);
  });

  test("bounds a stream of small frames", () => {
    const budget = new SocketBudget({
      messages: new TokenBucket({ capacity: 3, refillPerSecond: 1, now: () => 0 }),
      bytes: new TokenBucket({
        capacity: 1_000_000,
        refillPerSecond: 1_000_000,
        now: () => 0,
      }),
      now: () => 0,
    });

    expect(budget.take(10)).toBe(true);
    expect(budget.take(10)).toBe(true);
    expect(budget.take(10)).toBe(true);
    expect(budget.take(10)).toBe(false);
  });

  test("bounds total bytes even when frames are few", () => {
    const budget = new SocketBudget({
      messages: new TokenBucket({
        capacity: 100,
        refillPerSecond: 100,
        now: () => 0,
      }),
      bytes: new TokenBucket({
        capacity: 1_000,
        refillPerSecond: 1,
        now: () => 0,
      }),
      now: () => 0,
    });

    expect(budget.take(900)).toBe(true);
    expect(budget.take(900)).toBe(false);
  });
});
