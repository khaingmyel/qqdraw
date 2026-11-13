/**
 * Remote element smoothing.
 *
 * Peers send element changes a few dozen times a second. Applying each packet
 * straight to the scene makes a dragged element jump 20-30px and then stand
 * still for two frames out of three — the same problem remote cursors had.
 *
 * So a packet is a *target*: geometry walks toward it on every animation frame.
 * Only position and size are animated, and only between renders of the scene —
 * version and identity stay exactly what the server sent, which is what keeps a
 * smoothed position from ever being mistaken for a local edit (and re-broadcast).
 *
 * Deliberately a plain class: it mutates per-frame state outside React, so React
 * never re-renders because of it.
 */

export type ElementBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** How far apart two boxes are, counting size as well as position. */
export function boxSpread(a: ElementBox, b: ElementBox): number {
  return (
    Math.hypot(a.x - b.x, a.y - b.y) +
    Math.abs(a.width - b.width) +
    Math.abs(a.height - b.height)
  );
}

/** Time constant of the ease, in ms. Matches the cursor easing. */
const EASE_MS = 70;
/** Below this, the geometry has arrived (scene units). */
const SETTLE = 0.5;
/** A frame is never treated as longer than this. */
const MAX_STEP_MS = 64;

export class ElementMotion {
  private readonly motions = new Map<
    string,
    { current: ElementBox; target: ElementBox }
  >();
  private frame: number | null = null;
  private lastStepAt = 0;

  /** Called with the eased boxes each frame; the host writes them to the scene. */
  constructor(
    private readonly apply: (eased: Map<string, ElementBox>) => void,
  ) {}

  get size(): number {
    return this.motions.size;
  }

  /** Where an animated element is currently drawn, if it is animating. */
  currentOf(id: string): ElementBox | undefined {
    const motion = this.motions.get(id);
    return motion ? { ...motion.current } : undefined;
  }

  track(id: string, current: ElementBox, target: ElementBox): void {
    this.motions.set(id, { current: { ...current }, target: { ...target } });
  }

  drop(id: string): void {
    this.motions.delete(id);
  }

  clear(): void {
    this.motions.clear();
    this.stop();
  }

  start(): void {
    if (this.frame !== null || this.motions.size === 0) return;
    this.lastStepAt = performance.now();
    this.frame = requestAnimationFrame(this.step);
  }

  stop(): void {
    if (this.frame === null) return;
    cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  private readonly step = (): void => {
    this.frame = null;

    const now = performance.now();
    const dt = Math.min(MAX_STEP_MS, now - this.lastStepAt);
    this.lastStepAt = now;
    const remaining = 1 - Math.exp(-dt / EASE_MS);

    const eased = new Map<string, ElementBox>();
    let moving = false;

    for (const [id, motion] of this.motions) {
      const { current, target } = motion;

      if (boxSpread(current, target) < SETTLE) {
        // Snap the last fraction of a pixel and stop tracking it.
        motion.current = { ...target };
        eased.set(id, motion.current);
        this.motions.delete(id);
        continue;
      }

      current.x += (target.x - current.x) * remaining;
      current.y += (target.y - current.y) * remaining;
      current.width += (target.width - current.width) * remaining;
      current.height += (target.height - current.height) * remaining;

      eased.set(id, current);
      moving = true;
    }

    if (eased.size > 0) this.apply(eased);
    if (moving) this.frame = requestAnimationFrame(this.step);
  };
}
