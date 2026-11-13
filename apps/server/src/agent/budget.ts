import { env } from "../env.ts";

/**
 * How many agent requests one account may make in an hour.
 *
 * A turn spends real money and real seconds, and a board's link is its
 * invitation, so the budget is kept on the account rather than on the board: the
 * same person cannot get more turns by opening another tab, and a class of
 * students cannot drain a key from one shared board.
 *
 * In memory on purpose, like the rooms: this is one process, and a durable
 * counter would need a table whose write path costs more than the limit it
 * enforces. A restart forgets the window, which for a limit this small is the
 * safe direction to be wrong in — it lets someone ask again too soon, rather
 * than locking them out.
 */

export type AskVerdict =
  | { allowed: true }
  | { allowed: false; retryAfterMs: number; limit: number };

export class AskBudget {
  private readonly limit: number;
  private readonly windowMs: number;
  /** userId → the times they asked, oldest first, only within the window. */
  private readonly recent = new Map<string, number[]>();

  constructor(options: { limit?: number; windowMs?: number } = {}) {
    this.limit = Math.max(1, Math.floor(options.limit ?? 12));
    this.windowMs = Math.max(1_000, options.windowMs ?? 60 * 60 * 1000);
  }

  /**
   * Records an ask and says whether it was allowed.
   *
   * `now` is injectable so a test can move through an hour without waiting for
   * one.
   */
  take(userId: string, now = Date.now()): AskVerdict {
    const window = (this.recent.get(userId) ?? []).filter(
      (at) => now - at < this.windowMs,
    );

    if (window.length >= this.limit) {
      // Store the pruned list: an account that keeps asking must not keep every
      // timestamp it has ever produced.
      this.recent.set(userId, window);

      const oldest = window[0]!;
      return {
        allowed: false,
        // When the oldest ask falls out of the window, they have room again.
        retryAfterMs: Math.max(0, this.windowMs - (now - oldest)),
        limit: this.limit,
      };
    }

    window.push(now);
    this.recent.set(userId, window);
    return { allowed: true };
  }
}

/** One budget for the process, because it is one process's worth of money. */
export const askBudget = new AskBudget({ limit: env.agentAsksPerHour });
