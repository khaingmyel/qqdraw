"use client";

import type { SceneElement } from "@qqdraw/shared";

/**
 * Hands a batch of elements to the canvas a little at a time.
 *
 * A worker's turn arrives as one batch — a whole region, ready — because that is
 * what the room can authorise in one go without write contention. Applying it in
 * one go looks like a paste: fifteen shapes appear between two frames, and the
 * cursor that was supposed to be drawing them is already somewhere else.
 *
 * So the batch is a queue here, and the canvas receives it in the order it was
 * built: frame, node, its label, edge, its label. Containers always arrive
 * before the things bound to them, which is what makes one-at-a-time safe.
 *
 * Only agent batches go through this. A person's edit arrives as the small diff
 * they just made, and delaying that would be a lie about their own canvas.
 */

/** Elements per tick once the queue is long, so a huge region does not crawl. */
function chunkFor(backlog: number): number {
  if (backlog > 60) return 6;
  if (backlog > 24) return 3;
  return 1;
}

export class ElementReveal {
  private queue: SceneElement[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deliver: (elements: SceneElement[]) => void,
    /** Roughly a frame and a half: fast enough to read as drawing. */
    private readonly stepMs = 45,
  ) {}

  push(elements: readonly SceneElement[]): void {
    if (elements.length === 0) return;
    this.queue.push(...elements);
    this.schedule();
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
      const next = this.queue.splice(0, chunkFor(this.queue.length));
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
