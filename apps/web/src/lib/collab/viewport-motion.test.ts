import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ScrollMotion, type ScrollTarget } from "./viewport-motion";

/**
 * Same frame harness as the element easing: the test owns the clock and the
 * animation-frame queue.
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

function frame(dt: number): boolean {
  clock += dt;
  const next = frames.shift();
  if (!next) return false;
  next.cb(clock);
  return true;
}

/** A canvas whose scroll the test can read and move. */
function harness(initial: ScrollTarget | null) {
  let scroll = initial;
  const writes: ScrollTarget[] = [];
  const motion = new ScrollMotion(
    () => scroll,
    (next) => {
      scroll = next;
      writes.push(next);
    },
  );
  return {
    motion,
    writes,
    setScroll: (value: ScrollTarget | null) => {
      scroll = value;
    },
  };
}

describe("ScrollMotion", () => {
  test("a teleport is applied at once, not glided across the board", () => {
    const { motion, writes } = harness({ scrollX: 0, scrollY: 0 });

    // Distance 2000 exceeds the 1200 snap threshold.
    motion.moveTo({ scrollX: 2000, scrollY: 0 });

    expect(writes).toEqual([{ scrollX: 2000, scrollY: 0 }]);
    expect(motion.active).toBe(false);
    expect(frames.length).toBe(0);
  });

  test("a nearby target eases over frames and then settles exactly", () => {
    const { motion, writes } = harness({ scrollX: 0, scrollY: 0 });

    motion.moveTo({ scrollX: 100, scrollY: 0 });
    expect(motion.active).toBe(true);

    frame(16);
    expect(writes.at(-1)?.scrollX).toBeGreaterThan(0);
    expect(writes.at(-1)?.scrollX).toBeLessThan(100);

    for (let i = 0; i < 500 && motion.active && frame(8); i++) {
      // run until it arrives
    }

    expect(motion.active).toBe(false);
    expect(writes.at(-1)).toEqual({ scrollX: 100, scrollY: 0 });
    expect(frames.length).toBe(0);
  });

  test("a newer target replaces the old one rather than queueing", () => {
    const { motion, writes } = harness({ scrollX: 0, scrollY: 0 });

    motion.moveTo({ scrollX: 100, scrollY: 0 });
    motion.moveTo({ scrollX: -100, scrollY: 0 });

    for (let i = 0; i < 500 && motion.active && frame(8); i++) {
      // settle on the newest target
    }

    expect(writes.at(-1)).toEqual({ scrollX: -100, scrollY: 0 });
  });

  test("no canvas to read means the target is dropped", () => {
    const { motion, writes } = harness(null);
    motion.moveTo({ scrollX: 100, scrollY: 0 });

    expect(writes).toEqual([]);
    expect(motion.active).toBe(false);
    expect(frames.length).toBe(0);
  });

  test("a canvas that disappears mid-flight stops the ease", () => {
    const { motion, setScroll } = harness({ scrollX: 0, scrollY: 0 });
    motion.moveTo({ scrollX: 100, scrollY: 0 });

    setScroll(null);
    frame(16);

    expect(motion.active).toBe(false);
    expect(frames.length).toBe(0);
  });

  test("stop clears the target and cancels the frame", () => {
    const { motion } = harness({ scrollX: 0, scrollY: 0 });
    motion.moveTo({ scrollX: 100, scrollY: 0 });
    expect(frames.length).toBe(1);

    motion.stop();
    expect(motion.active).toBe(false);
    expect(frames.length).toBe(0);
  });
});
