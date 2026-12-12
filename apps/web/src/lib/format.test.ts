import { describe, expect, test } from "bun:test";
import { formatDay, formatRelativeTime } from "./format";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A fixed "now" so the relative wording is deterministic. */
const NOW = new Date("2024-09-03T12:00:00Z").getTime();
const at = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString();

describe("formatRelativeTime", () => {
  test("under a minute reads as 'just now', past or future", () => {
    expect(formatRelativeTime(at(0), NOW)).toBe("just now");
    expect(formatRelativeTime(at(-30_000), NOW)).toBe("just now");
    expect(formatRelativeTime(at(30_000), NOW)).toBe("just now");
  });

  test("minutes and hours", () => {
    expect(formatRelativeTime(at(-2 * MINUTE), NOW)).toBe("2 minutes ago");
    expect(formatRelativeTime(at(5 * MINUTE), NOW)).toBe("in 5 minutes");
    expect(formatRelativeTime(at(-3 * HOUR), NOW)).toBe("3 hours ago");
  });

  test("days, up to the month boundary", () => {
    expect(formatRelativeTime(at(-1 * DAY), NOW)).toBe("yesterday");
    expect(formatRelativeTime(at(-29 * DAY), NOW)).toBe("29 days ago");
  });

  test("a month or more falls back to an absolute date", () => {
    // Exactly 30 days is the first absolute case (the comparison is strict).
    expect(formatRelativeTime(at(-30 * DAY), NOW)).toBe("Aug 4, 2024");
  });

  test("an unparseable timestamp is empty, not 'Invalid Date'", () => {
    expect(formatRelativeTime("not a date", NOW)).toBe("");
  });
});

describe("formatDay", () => {
  test("a UTC day is shown as month and day", () => {
    expect(formatDay("2024-09-03")).toBe("Sep 3");
  });

  test("a value it cannot parse is echoed back rather than blanked", () => {
    expect(formatDay("nonsense")).toBe("nonsense");
  });
});
