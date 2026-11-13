import { env } from "../env.ts";

/**
 * Per-key request ceilings.
 *
 * The product has three things a person can make the server do that cost money
 * or reach a stranger: create boards, invite by email, and send mail. None of
 * them had a bound, so one account could invite an address a thousand times and
 * spend the deployment's mail reputation on it. This is the bound.
 *
 * A fixed window keyed on the caller, not a token bucket: the failure being
 * prevented is abuse at human speed, and "thirty this hour" is a rule a person
 * can be told and understand. The window is in memory, like the room registry
 * and the agent budget — one process, and a restart forgetting the window errs
 * towards letting someone try again, which is the safe direction.
 */
export type LimitVerdict =
  | { allowed: true }
  | { allowed: false; retryAfterMs: number; limit: number };

type Window = { count: number; resetAt: number };

/** How often expired keys are swept out of the map, at most. */
const PRUNE_INTERVAL_MS = 10 * 60_000;

export class HourlyLimit {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly windows = new Map<string, Window>();
  private lastPrunedAt: number;

  constructor(options: {
    limit: number;
    windowMs?: number;
    now?: () => number;
  }) {
    this.limit = Math.max(1, Math.floor(options.limit));
    this.windowMs = Math.max(1_000, options.windowMs ?? 60 * 60 * 1000);
    this.now = options.now ?? Date.now;
    this.lastPrunedAt = this.now();
  }

  /** Counts one use against `key`, or says when the window frees up. */
  take(key: string): LimitVerdict {
    const now = this.now();

    // Keys are account and board ids, so the map is bounded by the population —
    // but "bounded by the population" is not the same as "small". Sweeping at
    // most once per interval keeps the bookkeeping amortised to nothing.
    if (now - this.lastPrunedAt >= PRUNE_INTERVAL_MS) {
      this.lastPrunedAt = now;
      this.prune();
    }

    const window = this.windows.get(key);

    if (!window || window.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true };
    }

    if (window.count >= this.limit) {
      return {
        allowed: false,
        retryAfterMs: Math.max(0, window.resetAt - now),
        limit: this.limit,
      };
    }

    window.count += 1;
    return { allowed: true };
  }

  /** Forgets every key whose window has closed. */
  prune(): void {
    const now = this.now();
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}

/** How long a caller must wait, in the words the product uses. */
export function retryAfterLabel(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

const HOUR = 60 * 60 * 1000;

/**
 * One instance per rule, because a limit names a thing a person does rather than
 * a route: creating boards and inviting people are different budgets.
 */
export const boardsCreatedLimit = new HourlyLimit({
  limit: env.boardsPerHour,
  windowMs: HOUR,
});

export const invitesSentLimit = new HourlyLimit({
  limit: env.invitesPerHour,
  windowMs: HOUR,
});

/** Per board as well as per person: one crowded board should not eat the hour. */
export const invitesPerBoardLimit = new HourlyLimit({
  limit: env.invitesPerBoardPerHour,
  windowMs: HOUR,
});

/** Process-wide, so the mail provider never sees more than this from us. */
export const mailSendsLimit = new HourlyLimit({
  limit: env.mailSendsPerHour,
  windowMs: HOUR,
});
