import { describe, expect, test } from "bun:test";
import { HourlyLimit } from "./limits";

describe("HourlyLimit", () => {
  test("allows up to the limit and refuses past it", () => {
    const now = 0;
    const limit = new HourlyLimit({ limit: 3, now: () => now });

    expect(limit.take("a").allowed).toBe(true);
    expect(limit.take("a").allowed).toBe(true);
    expect(limit.take("a").allowed).toBe(true);

    const refused = limit.take("a");
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      expect(refused.limit).toBe(3);
      expect(refused.retryAfterMs).toBe(60 * 60 * 1000);
    }
  });

  test("counts each key separately", () => {
    const limit = new HourlyLimit({ limit: 1, now: () => 0 });

    expect(limit.take("a").allowed).toBe(true);
    expect(limit.take("b").allowed).toBe(true);
    expect(limit.take("a").allowed).toBe(false);
  });

  test("frees the window once it has passed", () => {
    let now = 0;
    const limit = new HourlyLimit({ limit: 1, windowMs: 1000, now: () => now });

    expect(limit.take("a").allowed).toBe(true);
    expect(limit.take("a").allowed).toBe(false);

    now = 1000;
    expect(limit.take("a").allowed).toBe(true);
  });

  test("reports the wait as the window closes", () => {
    let now = 0;
    const limit = new HourlyLimit({ limit: 1, windowMs: 60_000, now: () => now });

    limit.take("a");
    now = 30_000;

    const refused = limit.take("a");
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) expect(refused.retryAfterMs).toBe(30_000);
  });

  test("prune forgets expired keys without forgetting live ones", () => {
    let now = 0;
    const limit = new HourlyLimit({ limit: 1, windowMs: 1000, now: () => now });

    limit.take("old");
    now = 500;
    limit.take("live");
    now = 1000;

    limit.prune();

    // "live" is still inside its window, so its one request is not forgiven.
    expect(limit.take("live").allowed).toBe(false);
    // "old" has expired, so it starts again.
    expect(limit.take("old").allowed).toBe(true);
  });
});
