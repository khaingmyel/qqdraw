import { describe, expect, test } from "bun:test";
import { AskBudget } from "./budget";

const HOUR = 60 * 60 * 1000;

describe("AskBudget", () => {
  test("allows asks up to the limit", () => {
    const budget = new AskBudget();

    expect(budget.take("alice", 2, 0).allowed).toBe(true);
    expect(budget.take("alice", 2, 1).allowed).toBe(true);

    const third = budget.take("alice", 2, 2);
    expect(third.allowed).toBe(false);
  });

  test("counts each account separately", () => {
    const budget = new AskBudget();

    expect(budget.take("alice", 1, 0).allowed).toBe(true);
    expect(budget.take("bob", 1, 0).allowed).toBe(true);
    expect(budget.take("alice", 1, 1).allowed).toBe(false);
  });

  test("says when there will be room again, not just that it is full", () => {
    const budget = new AskBudget({ windowMs: HOUR });
    budget.take("alice", 1, 0);

    const refused = budget.take("alice", 1, 45 * 60 * 1000);
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      // The oldest ask leaves the window at the hour mark, so 15 minutes left.
      expect(refused.retryAfterMs).toBe(15 * 60 * 1000);
      expect(refused.limit).toBe(1);
    }
  });

  test("lets the account ask again once the oldest ask leaves the window", () => {
    const budget = new AskBudget({ windowMs: HOUR });
    budget.take("alice", 1, 0);

    expect(budget.take("alice", 1, HOUR + 1).allowed).toBe(true);
  });

  test("slides the window rather than resetting on the clock hour", () => {
    const budget = new AskBudget({ windowMs: HOUR });
    budget.take("alice", 2, 0);
    budget.take("alice", 2, 30 * 60 * 1000);

    // 30 minutes later the first has expired, so one slot is free again, not two.
    expect(budget.take("alice", 2, HOUR + 1).allowed).toBe(true);
    expect(budget.take("alice", 2, HOUR + 2).allowed).toBe(false);
  });

  test("forgets an account that has not asked inside the window", () => {
    const budget = new AskBudget({ windowMs: HOUR });
    budget.take("alice", 1, 0);
    budget.take("alice", 1, HOUR + 1);

    // Reading the same account again should not see the old asks at all.
    expect(budget.take("alice", 1, HOUR + 2).allowed).toBe(false);
  });

  test("a limit lowered mid-window refuses the next ask at once", () => {
    // The reason the limit is passed per call: an administrator changes it in
    // the dashboard while the process keeps running, and a budget that captured
    // its limit at boot would keep enforcing yesterday's number.
    const budget = new AskBudget({ windowMs: HOUR });
    expect(budget.take("alice", 5, 0).allowed).toBe(true);
    expect(budget.take("alice", 5, 1).allowed).toBe(true);
    expect(budget.take("alice", 5, 2).allowed).toBe(true);

    const refused = budget.take("alice", 2, 3);
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) expect(refused.limit).toBe(2);
  });

  test("a limit raised mid-window lets the next ask through", () => {
    const budget = new AskBudget({ windowMs: HOUR });
    budget.take("alice", 1, 0);
    expect(budget.take("alice", 1, 1).allowed).toBe(false);
    expect(budget.take("alice", 4, 2).allowed).toBe(true);
  });

  test("changing the limit does not refund the timestamps already spent", () => {
    // Down then back up: the asks stay counted, so this is not a way to reset a
    // window by toggling the setting.
    const budget = new AskBudget({ windowMs: HOUR });
    expect(budget.take("alice", 10, 0).allowed).toBe(true);
    expect(budget.take("alice", 10, 1).allowed).toBe(true);
    expect(budget.take("alice", 1, 2).allowed).toBe(false);
    expect(budget.take("alice", 10, 3).allowed).toBe(true);
  });

  test("a fractional or zero limit is still a working budget of one", () => {
    const budget = new AskBudget({ windowMs: HOUR });
    expect(budget.take("alice", 0, 0).allowed).toBe(true);
    expect(budget.take("alice", 0, 1).allowed).toBe(false);
  });
});
