import {
  DEFAULT_TIMINGS,
  type LocalOrchestratorOptions,
  type Orchestrator,
  type RunInput,
  type RunResult,
  type Timings,
} from "../staging.ts";
import { runTurn } from "./turn.ts";
import type { TurnContext } from "./types.ts";

/**
 * The in-process orchestrator.
 *
 * Kept behind `Orchestrator` because the next step after a fixed wave is a graph
 * that can re-plan mid-turn — a worker fails, the split was wrong, the person
 * changes their mind. That is a different data structure, not a different idea,
 * so the caller should not have to care which one it is holding.
 */
export class LocalOrchestrator implements Orchestrator {
  private readonly timings: Timings;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: LocalOrchestratorOptions = {}) {
    const scale =
      Number.isFinite(options.delayScale) && (options.delayScale ?? 0) > 0
        ? (options.delayScale as number)
        : 1;

    const merged = { ...DEFAULT_TIMINGS, ...options.timings };

    this.timings = {
      ...merged,
      staggerMs: merged.staggerMs * scale,
      // Cadence is deliberately not scaled: slower means smaller hops.
      settleMs: merged.settleMs * scale,
      cursorSpeed: merged.cursorSpeed / scale,
    };

    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  async run(input: RunInput): Promise<RunResult> {
    const context: TurnContext = {
      timings: this.timings,
      now: this.now,
      sleep: this.sleep,
    };

    return runTurn(context, input);
  }
}
