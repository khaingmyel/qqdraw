"use client";

import {
  AGENT_REVEAL_STEP_MS,
  revealChunk,
  type SceneElement,
} from "@qqdraw/shared";

/**
 * Hands a batch of elements to the canvas a little at a time.
 *
 * A worker sends one batch per action — a box with its label, an arrow with its
 * label and cardinalities — and a sequence still arrives whole, because a
 * timeline is read as one thing. Applying a batch in one go looks like a paste:
 * several shapes appear between two frames, and the cursor that was supposed to
 * be drawing them is already somewhere else.
 *
 * So a batch is a queue here, and the canvas receives it in the order it was
 * built: node, its label, edge, its label. Containers always arrive before the
 * things bound to them, which is what makes one-at-a-time safe.
 *
 * Only agent batches go through this. A person's edit arrives as the small diff
 * they just made, and delaying that would be a lie about their own canvas.
 */

/**
 * How many elements to hand over per tick.
 *
 * The rule lives in the shared package because the orchestrator has to rest its
 * cursor for exactly this long: a batch that takes 540 ms to appear under a
 * cursor that leaves after 100 ms is a cursor drawing nothing at all.
 */
export class ElementReveal {
  private queue: SceneElement[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deliver: (elements: SceneElement[]) => void,
    /** Roughly a frame and a half: fast enough to read as drawing. */
    private readonly stepMs = AGENT_REVEAL_STEP_MS,
  ) {}

  /** Elements per tick for the current backlog. */
  private chunkFor(backlog: number): number {
    return revealChunk(backlog, this.stepMs);
  }

  push(elements: readonly SceneElement[]): void {
    if (elements.length === 0) return;
    this.queue.push(...elements);
    this.schedule();
  }

  /**
   * Removes elements that have since been deleted from the queue.
   *
   * An undo can land while a batch is still being revealed: the turn is
   * finished as far as the server is concerned, but this tab is still painting
   * it. The tombstones would arrive first, then the rest of the batch would
   * follow and put the drawing back — on one canvas, until the next snapshot.
   *
   * A label bound to a dropped shape goes with it, because a text whose
   * container is gone is a stray word on the board.
   */
  drop(ids: ReadonlySet<string>): void {
    if (ids.size === 0 || this.queue.length === 0) return;

    this.queue = this.queue.filter((element) => {
      if (ids.has(String(element.id))) return false;
      const container = (element as { containerId?: unknown }).containerId;
      return !(typeof container === "string" && ids.has(container));
    });

    if (this.queue.length === 0) this.stop();
  }

  /**
   * Drops whatever is still waiting.
   *
   * Called when an authoritative snapshot arrives: the snapshot already contains
   * these elements, and revealing them afterwards would re-apply an older copy
   * over the newer one.
   */
  discard(): void {
    this.stop();
    this.queue.length = 0;
  }

  private schedule(): void {
    if (this.timer !== null || this.queue.length === 0) return;

    this.timer = setTimeout(() => {
      this.timer = null;
      const next = this.queue.splice(0, this.chunkFor(this.queue.length));
      if (next.length > 0) this.deliver(next);
      this.schedule();
    }, this.stepMs);
  }

  private stop(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }
}
