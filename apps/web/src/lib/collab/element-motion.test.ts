import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ElementMotion, type ElementBox } from "./element-motion";

/**
 * The class runs on animation frames, so the test owns time: `performance.now`
 * is a counter the test advances, and `requestAnimationFrame` queues callbacks
 * the test drains one at a time.
 */
let clock = 0;
let sequence = 1;
let frames: { id: number; cb: (time: number) => void }[] = [];

const originalNow = performance.now.bind(performance);
const originalRaf = globalThis.requestAnimationFrame;
const originalCancel = globalThis.cancelAnimationFrame;

beforeEach(() => {
  clock = 0;
  sequence = 1;
  frames = [];
  performance.now = () => clock;
  globalThis.requestAnimationFrame = ((cb: (time: number) => void) => {
    const id = sequence++;
    frames.push({ id, cb });
    return id;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => {
    frames = frames.filter((frame) => frame.id !== id);
  }) as typeof cancelAnimationFrame;
});

afterEach(() => {
  performance.now = originalNow;
  globalThis.requestAnimationFrame = originalRaf;
  globalThis.cancelAnimationFrame = originalCancel;
});

/** Advance the clock, then run the single frame that is queued. */
function frame(dt: number): boolean {
  clock += dt;
  const next = frames.shift();
  if (!next) return false;
  next.cb(clock);
  return true;
}

const box = (x: number, y: number, width: number, height: number): ElementBox => ({
  x,
  y,
  width,
  height,
});

function recorder() {
  const applied: Map<string, ElementBox>[] = [];
  const motion = new ElementMotion((eased) => applied.push(eased));
  return { motion, applied };
}

describe("ElementMotion", () => {
  test("start schedules nothing until there is something to animate", () => {
    const { motion } = recorder();
    motion.start();
    expect(frames.length).toBe(0);

    motion.track("a", box(0, 0, 0, 0), box(100, 0, 10, 10));
    motion.start();
    expect(frames.length).toBe(1);
  });

  test("a tracked box walks toward its target over frames", () => {
    const { motion, applied } = recorder();
    motion.track("a", box(0, 0, 0, 0), box(100, 0, 10, 10));
    motion.start();

    frame(16);

    const current = motion.currentOf("a");
    expect(current?.x).toBeGreaterThan(0);
    expect(current?.x).toBeLessThan(100);
    expect(applied.length).toBe(1);
  });

  test("a long frame is clamped, so the ease never jumps in one step", () => {
    const { motion } = recorder();
    motion.track("a", box(0, 0, 0, 0), box(100, 0, 10, 10));
    motion.start();

    // 1000 ms is treated as 64 ms: 1 - e^(-64/70) ≈ 0.60 of the way.
    frame(1000);

    const x = motion.currentOf("a")?.x ?? 0;
    expect(x).toBeGreaterThan(55);
    expect(x).toBeLessThan(65);
  });

  test("arriving snaps to the exact target, stops, and drops the element", () => {
    const { motion, applied } = recorder();
    const target = box(100, 50, 10, 10);
    motion.track("a", box(0, 0, 0, 0), target);
    motion.start();

    for (let i = 0; i < 500 && frame(8); i++) {
      // run until the ease settles
    }

    expect(motion.currentOf("a")).toBeUndefined();
    expect(applied.at(-1)?.get("a")).toEqual(target);
    expect(frames.length).toBe(0);
  });

  test("an already-arrived box snaps on the first frame", () => {
    const { motion, applied } = recorder();
    const target = box(5, 5, 10, 10);
    motion.track("a", box(5, 5, 10, 10), target);
    motion.start();

    frame(16);

    expect(motion.currentOf("a")).toBeUndefined();
    expect(applied[0]?.get("a")).toEqual(target);
  });

  test("currentOf hands back a copy, not the live box", () => {
    const { motion } = recorder();
    motion.track("a", box(1, 2, 3, 4), box(1, 2, 3, 4));

    const current = motion.currentOf("a");
    if (current) current.x = 999;

    expect(motion.currentOf("a")?.x).toBe(1);
  });

  test("drop and clear remove tracked boxes", () => {
    const { motion } = recorder();
    motion.track("a", box(0, 0, 1, 1), box(0, 0, 1, 1));
    motion.track("b", box(0, 0, 1, 1), box(0, 0, 1, 1));

    motion.drop("a");
    expect(motion.size).toBe(1);

    motion.clear();
    expect(motion.size).toBe(0);
  });

  test("stop cancels the queued frame", () => {
    const { motion } = recorder();
    motion.track("a", box(0, 0, 0, 0), box(100, 0, 10, 10));
    motion.start();
    expect(frames.length).toBe(1);

    motion.stop();
    expect(frames.length).toBe(0);
  });
});
