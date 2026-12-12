/**
 * The shapes the pieces of a turn pass between them.
 *
 * Low-level on purpose: every drawing module depends on this one, and this one
 * depends on none of them. An orchestrator lends its clock and cadence as a
 * `TurnContext` rather than being reached into, so a worker can be run without
 * one existing.
 */
import type { AgentNode, AgentTurnState, SceneElement } from "@qqdraw/shared";
import type { ArtifactLayout } from "../build.ts";
import type { EditAction, EditCandidate } from "../edit.ts";
import type { RegionPlan } from "../partition.ts";
import type { ScaffoldPlan } from "../scaffold.ts";
import type { Sketch, SketchViewport } from "../sketch.ts";
import type { AgentBoard, Point, Timings } from "../staging.ts";

/** The clock and cadence an orchestrator hands to the pieces of a turn. */
export type TurnContext = {
  timings: Timings;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

export type DrawSketchArgs = {
  board: AgentBoard;
  sketch: Sketch;
  requestId: string;
  by: string;
  origin: Point;
  viewport?: SketchViewport | null;
  signal: AbortSignal;
  publish: (state: AgentTurnState) => void;
  supervisor: AgentNode;
  nodes: AgentNode[];
  seated: Set<string>;
  onElements: (count: number) => void;
};

export type DrawScaffoldArgs = {
  board: AgentBoard;
  scaffold: ScaffoldPlan;
  requestId: string;
  by: string;
  origin: Point;
  signal: AbortSignal;
  publish: (state: AgentTurnState) => void;
  supervisor: AgentNode;
  nodes: AgentNode[];
  seated: Set<string>;
  onElements: (count: number) => void;
};

export type DrawEditsArgs = {
  board: AgentBoard;
  actions: readonly EditAction[];
  candidates: readonly EditCandidate[];
  elements: readonly SceneElement[];
  requestId: string;
  by: string;
  origin: Point;
  viewport?: SketchViewport | null;
  signal: AbortSignal;
  publish: (state: AgentTurnState) => void;
  supervisor: AgentNode;
  nodes: AgentNode[];
  seated: Set<string>;
  onElements: (count: number) => void;
};

export type DrawRegionArgs = {
  board: AgentBoard;
  region: RegionPlan;
  artifact: ArtifactLayout;
  /**
   * Where the artifact sits inside the packed area.
   *
   * Kept beside the artifact rather than inside it: the builder needs the
   * layout, the cursor needs the position, and only the supervisor's pack
   * knows both.
   */
  at: Point;
  index: number;
  requestId: string;
  by: string;
  origin: Point;
  centre: Point;
  signal: AbortSignal;
  seated: Set<string>;
  nodes: AgentNode[];
  supervisor: AgentNode;
  publish: (state: AgentTurnState) => void;
  onDrawn: (count: number) => void;
};

export type ReleaseFrameArgs = {
  board: AgentBoard;
  region: RegionPlan;
  artifact: ArtifactLayout;
  at: Point;
  requestId: string;
  by: string;
  origin: Point;
};
