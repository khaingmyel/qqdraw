/**
 * What one connection may spend on the wire.
 *
 * A websocket is a standing invitation to talk, and the frame ceiling
 * (`maxPayloadLength`) bounds one frame, not a stream of them. Without a budget,
 * one socket can push tens of megabytes a second at the room, and every frame is
 * parsed, merged and written to Postgres whether or not anyone is watching.
 *
 * Two buckets rather than one: edits are tiny and frequent, files are rare and
 * large, and a single counter in either unit would be wrong for the other. A
 * token bucket rather than a fixed window because the traffic is bursty by
 * nature — a paste, a drag of twenty shapes — and a person should not be cut off
 * mid-gesture for having been quiet a moment before.
 */
export class TokenBucket {
  private tokens: number;
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly now: () => number;
  private lastRefill: number;

  constructor(options: {
    capacity: number;
    refillPerSecond: number;
    now?: () => number;
  }) {
    this.capacity = Math.max(1, options.capacity);
    this.refillPerMs = Math.max(0.001, options.refillPerSecond) / 1000;
    this.now = options.now ?? Date.now;
    this.tokens = this.capacity;
    this.lastRefill = this.now();
  }

  /** Spends `amount` tokens, or refuses without spending anything. */
  take(amount = 1): boolean {
    const now = this.now();
    const elapsed = Math.max(0, now - this.lastRefill);
    this.lastRefill = now;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);

    if (amount > this.tokens) return false;

    this.tokens -= amount;
    return true;
  }

  /** Hands back what a paired check decided not to spend. */
  refund(amount = 1): void {
    this.tokens = Math.min(this.capacity, this.tokens + amount);
  }
}

/**
 * The budgets for one connection.
 *
 * Sized from what a person's client actually sends: presence is throttled to
 * 25/s and element batches arrive with a drag, so the message bucket is several
 * times that, and the byte bucket holds one large image paste plus room for the
 * frames around it.
 */
export class SocketBudget {
  private readonly messages: TokenBucket;
  private readonly bytes: TokenBucket;

  constructor(options?: {
    messages?: TokenBucket;
    bytes?: TokenBucket;
    now?: () => number;
  }) {
    const now = options?.now;
    this.messages =
      options?.messages ??
      new TokenBucket({ capacity: 240, refillPerSecond: 80, now });
    this.bytes =
      options?.bytes ??
      new TokenBucket({
        capacity: 48 * 1024 * 1024,
        refillPerSecond: 8 * 1024 * 1024,
        now,
      });
  }

  /** One frame of `size` characters, or a refusal with nothing spent. */
  take(size: number): boolean {
    // The message budget is checked first and spent second, so a frame refused
    // for being too large does not also cost a message.
    if (!this.messages.take()) return false;
    if (!this.bytes.take(Math.max(1, size))) {
      // Give the message back: the frame never counted, and a client that
      // pauses should not find itself short of messages as well as bytes.
      this.messages.refund();
      return false;
    }
    return true;
  }
}
