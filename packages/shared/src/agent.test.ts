import { describe, expect, test } from "bun:test";
import {
  AGENT_REVEAL_MS,
  AGENT_REVEAL_STEP_MS,
  revealChunk,
  revealDurationMs,
} from "./agent";

/**
 * The two sides of a reveal have to agree on one number.
 *
 * The browser spreads an agent's batch over the window; the orchestrator rests
 * its cursor for the same window. They were independent once — the drawing took
 * 540 ms while the cursor rested 100 ms — and the result was a cursor that
 * finished a row before the row had finished appearing.
 */
describe("agent reveal pacing", () => {
  test("spreads a whole batch over one window, whatever its size", () => {
    for (const count of [5, 18, 36, 120]) {
      const duration = revealDurationMs(count);
      expect(duration).toBeLessThanOrEqual(AGENT_REVEAL_MS);
      expect(duration).toBeGreaterThan(0);
    }
  });

  test("still hands a short batch over one element at a time", () => {
    // Order is the point for a diagram node and its label: they must not arrive
    // together, or the label can be painted before the box it sits in.
    expect(revealChunk(1)).toBe(1);
    expect(revealChunk(3)).toBe(1);
    expect(revealDurationMs(3)).toBeGreaterThanOrEqual(3 * AGENT_REVEAL_STEP_MS);
  });

  test("moves bigger batches in bigger slices", () => {
    expect(revealChunk(36)).toBeGreaterThan(revealChunk(4));
    expect(revealChunk(120)).toBeGreaterThan(revealChunk(36));
  });

  test("says nothing about an empty batch", () => {
    expect(revealDurationMs(0)).toBe(0);
  });

  test("scales with the tick it is given", () => {
    // A slower host ticks less often, so each tick carries more.
    expect(revealChunk(36, 100)).toBeGreaterThan(revealChunk(36, 20));
  });
});
