/**
 * The agent turn, kept as one entry point.
 *
 * The turn itself lives in `run/`: `LocalOrchestrator` paces it,
 * `runTurn` decides what it does, each worker draws in its own module, and
 * `roomBoard` is the only piece that knows about rooms. They are re-exported
 * here so every caller keeps importing the same module, and so the shared
 * geometry and pacing of `staging.ts` stay part of this module's surface.
 */
export { LocalOrchestrator } from "./run/orchestrator.ts";
export { roomBoard } from "./run/room-board.ts";
export * from "./staging.ts";
