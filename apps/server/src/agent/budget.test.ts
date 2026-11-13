import { describe, expect, test } from "bun:test";
import { AskBudget } from "./budget";

const HOUR = 60 * 60 * 1000;

describe("AskBudget", () => {
  test("allows asks up to the limit", () => {
    const budget = new AskBudget({ limit: 2 });

    expect(budget.take("alice", 0).allowed).toBe(true);
    expect(budget.take("alice", 1).allowed).toBe(true);

    const third = budget.take("alice", 2);
    expect(third.allowed).toBe(false);
  });

  test("counts each account separately", () => {
    const budget = new AskBudget({ limit: 1 });

    expect(budget.take("alice", 0).allowed).toBe(true);
    expect(budget.take("bob", 0).allowed).toBe(true);
    expect(budget.take("alice", 1).allowed).toBe(false);
  });

  test("says when there will be room again, not just that it is full", () => {
    const budget = new AskBudget({ limit: 1, windowMs: HOUR });
    budget.take("alice", 0);

    const refused = budget.take("alice", 45 * 60 * 1000);
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      // The oldest ask leaves the window at the hour mark, so 15 minutes left.
      expect(refused.retryAfterMs).toBe(15 * 60 * 1000);
    }
  });

  test("lets the account ask again once the oldest ask leaves the window", () => {
    const budget = new AskBudget({ limit: 1, windowMs: HOUR });
    budget.take("alice", 0);

    expect(budget.take("alice", HOUR + 1).allowed).toBe(true);
  });

  test("slides the window rather than resetting on the clock hour", () => {
    const budget = new AskBudget({ limit: 2, windowMs: HOUR });
    budget.take("alice", 0);
    budget.take("alice", 30 * 60 * 1000);

    // 30 minutes later the first has expired, so one slot is free again, not two.
    expect(budget.take("alice", HOUR + 1).allowed).toBe(true);
    expect(budget.take("alice", HOUR + 2).allowed).toBe(false);
  });

  test("forgets an account that has not asked inside the window", () => {
    const budget = new AskBudget({ limit: 1, windowMs: HOUR });
    budget.take("alice", 0);
    budget.take("alice", HOUR + 1);

    // Reading the same account again should not see the old asks at all.
    expect(budget.take("alice", HOUR + 2).allowed).toBe(false);
  });
});
