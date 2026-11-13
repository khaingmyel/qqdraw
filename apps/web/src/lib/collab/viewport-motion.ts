/**
 * Remote viewport smoothing for follow mode.
 *
 * The followed person pushes what they can see roughly 16 times a second. A
 * follower that applies each push straight to its scroll jumps a step per
 * packet and then stands still until the next one — exactly the problem remote
 * cursors and remote element geometry had.
 *
 * So a pushed viewport is a *target*: scroll walks toward it on every animation
 * frame, and a newer target simply replaces the old one rather than queueing.
 * Zoom is deliberately not eased — scroll units change scale with it, so the
 * owner applies that directly and this only moves the view.
 */

export type ScrollTarget = {
  scrollX: number;
  scrollY: number;
};

/** Time constant of the ease, in ms. Matches the cursor and element easing. */
const EASE_MS = 70;
/** Below this the viewport has arrived (scene units). */
const SETTLE = 0.5;
/** A frame is never treated as longer than this. */
const MAX_STEP_MS = 64;
/**
 * A jump this large is not a pan but the first look at somebody (or a
 * teleport). Gliding there would read as the board flying past, so snap.
 */
const SNAP_DISTANCE = 1200;

export class ScrollMotion {
  private target: ScrollTarget | null = null;
  private frame: number | null = null;
  private lastStepAt = 0;

  constructor(
    /** Where the canvas is now, or `null` if it is gone. */
    private readonly read: () => ScrollTarget | null,
    private readonly write: (scroll: ScrollTarget) => void,
  ) {}

  /** True while a target is still being approached. */
  get active(): boolean {
    return this.target !== null;
  }

  /** Aims at a viewport. The newest target always wins, so nothing queues. */
  moveTo(target: ScrollTarget): void {
    const current = this.read();
    if (!current) return;

    const distance = Math.hypot(
      target.scrollX - current.scrollX,
      target.scrollY - current.scrollY,
    );

    if (distance > SNAP_DISTANCE) {
      this.stop();
      this.write(target);
      return;
    }

    this.target = { ...target };
    this.start();
  }

  stop(): void {
    this.target = null;
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
  }

  private start(): void {
    if (this.frame !== null) return;
    this.lastStepAt = performance.now();
    this.frame = requestAnimationFrame(this.step);
  }

  private readonly step = (): void => {
    this.frame = null;

    if (!this.target) return;

    const current = this.read();
    if (!current) {
      this.target = null;
      return;
    }

    const now = performance.now();
    const dt = Math.min(MAX_STEP_MS, now - this.lastStepAt);
    this.lastStepAt = now;
    const remaining = 1 - Math.exp(-dt / EASE_MS);

    const dx = this.target.scrollX - current.scrollX;
    const dy = this.target.scrollY - current.scrollY;

    if (Math.hypot(dx, dy) < SETTLE) {
      // Snap the last fraction and stop: an idle follower writes nothing.
      this.write(this.target);
      this.target = null;
      return;
    }

    this.write({
      scrollX: current.scrollX + dx * remaining,
      scrollY: current.scrollY + dy * remaining,
    });
    this.frame = requestAnimationFrame(this.step);
  };
}
