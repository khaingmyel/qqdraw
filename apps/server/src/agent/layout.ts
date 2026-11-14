import {
  isMarkerKind,
  type DiagramPlan,
  type PlanEdge,
  type PlanNode,
  type PlanNodeKind,
} from "./plan.ts";

/**
 * Layered layout for a diagram: ranks top to bottom, nodes side by side.
 *
 * Synchronous and dependency-free on purpose. `elkjs` was tried first and lays
 * out beautifully, but `layout()` leaves a live handle behind on Bun, so any
 * script or test that uses it never exits. A few hundred lines would be
 * justified for a hard graph; for architecture-sized diagrams (tens of nodes)
 * rank + barycentre ordering is enough, and being pure makes it testable.
 *
 * There is no `lanes` support yet: rank is derived from the edges, which is what
 * a flow wants, and a lane is a different constraint. Better absent than
 * half-working.
 */

export type LaidOutNode = PlanNode & {
  x: number;
  y: number;
  /** Both are fixed before layout, so arrows can be clipped to them. */
  width: number;
  height: number;
  /** Which rank it sits in, top to bottom. Routing reads this to choose a side. */
  rank: number;
};

export type RoutePoint = { x: number; y: number };

/**
 * A plan edge with the path its arrow follows, in artifact coordinates.
 *
 * The path is computed here rather than in the builder because it is geometry,
 * and it is the part that decides whether the picture reads cleanly: an arrow
 * that travels in the gaps between ranks never crosses a box.
 */
export type LaidOutEdge = PlanEdge & { points: RoutePoint[] };

export type LaidOutPlan = {
  title: string;
  /** In draw order: top rank first, left to right, so a reveal reads downwards. */
  nodes: LaidOutNode[];
  edges: LaidOutEdge[];
  /** The artifact's size, which is how the supervisor reserves space for it. */
  width: number;
  height: number;
};

export const NODE_MIN_WIDTH = 140;
export const NODE_MAX_WIDTH = 280;
export const NODE_MIN_HEIGHT = 56;
export const NODE_PADDING = 16;
/** Vertical distance between ranks. */
export const RANK_GAP = 88;
/** Horizontal distance between neighbours inside one rank. */
export const NODE_GAP = 48;
export const ARTIFACT_PADDING = 24;

/** The square a start or end mark occupies. A dot, not a box. */
export const MARKER_SIZE = 32;

/** How far a self-transition stands off its box, and how far it rises. */
const LOOP_OUT = 36;
const LOOP_RISE = 12;
/** Clearance beyond the right of the graph for a back-edge or a rank skip. */
const CHANNEL_GAP = 32;
/** Separation between channels, so two routed edges do not share one line. */
const CHANNEL_STEP = 14;
/** Below this a coordinate is the same coordinate, not a small offset. */
const ROUTE_EPSILON = 1;

/**
 * Room above the first rank for the region's heading.
 *
 * A designer reads a block before reading its boxes, so every region carries a
 * title and an accent rule. The space is reserved here rather than in the
 * builder because it is part of the artifact's size: the supervisor packs by it
 * and the worker's cursor travels to it.
 */
export const HEADER_HEIGHT = 52;

/** Distance between two regions' frames. Wide enough to read as separate work. */
export const FRAME_GAP = 96;

/** Packed regions wrap at about this width, so one turn does not run off-screen. */
export const PACK_MAX_WIDTH = 1_600;

const FONT_SIZE = 16;
/** Helvetica-ish average advance; only used to size boxes, never to draw. */
const CHAR_WIDTH = 0.55;
const LINE_HEIGHT = 20;

/** The box a label needs. Deliberately generous: text that overflows a box
 *  looks like a bug, text with room looks deliberate. */
export function measureNode(
  label: string,
  kind?: PlanNodeKind,
): { width: number; height: number } {
  // A start or an end is a dot with no words in it, so no label is measured.
  if (kind !== undefined && isMarkerKind(kind)) {
    return { width: MARKER_SIZE, height: MARKER_SIZE };
  }

  // A label may be several lines — an entity lists its attributes — so the box is
  // sized by its longest line and its total line count, not by its character
  // count: twelve attributes make a tall box, not a wide one.
  const segments = label.split("\n");
  const textWidth =
    Math.max(...segments.map((line) => line.length)) * FONT_SIZE * CHAR_WIDTH;

  const width = Math.round(
    Math.min(NODE_MAX_WIDTH, Math.max(NODE_MIN_WIDTH, textWidth + NODE_PADDING * 2)),
  );
  const inner = Math.max(1, width - NODE_PADDING * 2);
  // A line that does not fit wraps, so a long attribute can still take two rows.
  const lines = segments.reduce(
    (total, line) =>
      total + Math.max(1, Math.ceil((line.length * FONT_SIZE * CHAR_WIDTH) / inner)),
    0,
  );
  const height = Math.max(
    NODE_MIN_HEIGHT,
    NODE_PADDING * 2 + lines * LINE_HEIGHT,
  );

  return { width, height };
}

/**
 * Rank by longest path, ignoring back-edges so a cycle cannot inflate the whole
 * graph. A back-edge is still drawn — only its influence on rank is dropped.
 */
function assignRanks(
  ids: readonly string[],
  edges: readonly PlanEdge[],
): Map<string, number> {
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const edge of edges) out.get(edge.from)?.push(edge.to);

  const colour = new Map<string, 0 | 1 | 2>();
  const postorder: string[] = [];
  const backEdges = new Set<string>();

  const visit = (id: string): void => {
    colour.set(id, 1);
    for (const next of out.get(id) ?? []) {
      const state = colour.get(next) ?? 0;
      if (state === 1) {
        backEdges.add(`${id}>${next}`);
        continue;
      }
      if (state === 0) visit(next);
    }
    colour.set(id, 2);
    postorder.push(id);
  };

  for (const id of ids) {
    if ((colour.get(id) ?? 0) === 0) visit(id);
  }

  const rank = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const id of postorder.reverse()) {
    for (const next of out.get(id) ?? []) {
      if (backEdges.has(`${id}>${next}`)) continue;
      rank.set(next, Math.max(rank.get(next)!, rank.get(id)! + 1));
    }
  }

  return rank;
}

/**
 * Orders each rank to reduce crossings: a few barycentre sweeps, alternating
 * direction. Ties break on the previous index and then on id, so the result is
 * the same on every machine and every run.
 */
function orderColumns(
  ids: readonly string[],
  edges: readonly PlanEdge[],
  rank: ReadonlyMap<string, number>,
): Map<number, string[]> {
  const columns = new Map<number, string[]>();
  for (const id of ids) {
    const at = rank.get(id)!;
    const list = columns.get(at) ?? [];
    list.push(id);
    columns.set(at, list);
  }

  const predecessors = new Map<string, string[]>(ids.map((id) => [id, []]));
  const successors = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const edge of edges) {
    predecessors.get(edge.to)?.push(edge.from);
    successors.get(edge.from)?.push(edge.to);
  }

  const position = new Map<string, number>();
  const reindex = (): void => {
    for (const list of columns.values()) {
      list.forEach((id, index) => position.set(id, index));
    }
  };
  reindex();

  const ranks = [...columns.keys()].sort((a, b) => a - b);

  for (let sweep = 0; sweep < 4; sweep++) {
    const forward = sweep % 2 === 0;
    const order = forward ? ranks : [...ranks].reverse();

    for (const at of order) {
      const list = columns.get(at)!;
      const neighbours = forward ? predecessors : successors;
      const expectedRank = forward ? at - 1 : at + 1;

      const scored = list.map((id, index) => {
        const adjacent = (neighbours.get(id) ?? []).filter(
          (other) => rank.get(other) === expectedRank,
        );
        const barycentre =
          adjacent.length === 0
            ? index
            : adjacent.reduce((sum, other) => sum + (position.get(other) ?? 0), 0) /
              adjacent.length;

        return { id, barycentre, index };
      });

      scored.sort(
        (a, b) =>
          a.barycentre - b.barycentre ||
          a.index - b.index ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );

      columns.set(
        at,
        scored.map((entry) => entry.id),
      );
      scored.forEach((entry, index) => position.set(entry.id, index));
    }
  }

  return columns;
}

/**
 * Whether an edge has to go around the outside of the graph.
 *
 * A downward edge to the very next rank can elbow through the gap between them.
 * A back-edge, or a downward edge that skips ranks, has to leave that gap and
 * come back, so it needs a channel to the right of every box.
 */
function needsChannel(from: LaidOutNode, to: LaidOutNode): boolean {
  return from.id !== to.id && to.rank !== from.rank && to.rank !== from.rank + 1;
}

/**
 * The path an arrow takes between two boxes, in artifact coordinates.
 *
 * Orthogonal on purpose: every segment is either horizontal or vertical, and the
 * horizontals sit in the empty band between ranks. A straight centre-to-centre
 * line is shorter, but it cuts through the gap diagonally, through any box that
 * happens to sit in the way, and reads as a scribble once a diagram has more
 * than a handful of edges.
 *
 * The cases, in the order they are tried:
 *
 *   same box            → a small loop out of its right side
 *   same rank           → through the gap beside them, or below the rank when
 *                         another box sits in that gap
 *   next rank down      → one elbow halfway through the gap
 *   further down        → out into the first gap, down a channel on the right,
 *                         back in through the gap above the target
 *   upwards (back-edge) → down into the gap, up the channel, in from below
 *
 * Only the first and last points touch a box, so the arrow is bound to the same
 * shapes it was before; the points between them stay inside gaps.
 */
function routeEdge(
  from: LaidOutNode,
  to: LaidOutNode,
  channel: number | undefined,
  nodes: readonly LaidOutNode[],
): RoutePoint[] {
  const fromLeft = from.x;
  const fromRight = from.x + from.width;
  const fromTop = from.y;
  const fromBottom = from.y + from.height;
  const toLeft = to.x;
  const toRight = to.x + to.width;
  const toTop = to.y;
  const toBottom = to.y + to.height;
  const fromCx = fromLeft + from.width / 2;
  const toCx = toLeft + to.width / 2;
  const fromCy = fromTop + from.height / 2;
  const toCy = toTop + to.height / 2;

  // A state that moves to itself loops out and back, rather than becoming a
  // zero-length arrow that no reader can see.
  if (from.id === to.id) {
    return [
      { x: fromRight, y: fromCy + LOOP_RISE },
      { x: fromRight + LOOP_OUT, y: fromCy + LOOP_RISE },
      { x: fromRight + LOOP_OUT, y: fromCy - LOOP_RISE },
      { x: fromRight, y: fromCy - LOOP_RISE },
    ];
  }

  if (from.rank === to.rank) {
    const toTheRight = toLeft >= fromLeft;
    const x1 = toTheRight ? fromRight : fromLeft;
    const x2 = toTheRight ? toLeft : toRight;
    const midX = (x1 + x2) / 2;

    // The gap beside two boxes is clear unless a third box in the same rank sits
    // in the middle of it.
    const blocked = nodes.some(
      (node) =>
        node.rank === from.rank &&
        node.id !== from.id &&
        node.id !== to.id &&
        midX > node.x &&
        midX < node.x + node.width,
    );

    if (!blocked) {
      if (Math.abs(fromCy - toCy) <= ROUTE_EPSILON) {
        return [
          { x: x1, y: fromCy },
          { x: x2, y: toCy },
        ];
      }
      return [
        { x: x1, y: fromCy },
        { x: midX, y: fromCy },
        { x: midX, y: toCy },
        { x: x2, y: toCy },
      ];
    }

    // Boxes in the way: drop below the rank, cross, and come back up.
    const below = Math.max(fromBottom, toBottom) + RANK_GAP / 2;
    return [
      { x: fromCx, y: fromBottom },
      { x: fromCx, y: below },
      { x: toCx, y: below },
      { x: toCx, y: toBottom },
    ];
  }

  if (to.rank > from.rank) {
    const start = { x: fromCx, y: fromBottom };
    const end = { x: toCx, y: toTop };

    // The next rank down: a straight drop when the boxes line up, otherwise one
    // elbow halfway through the gap. Either way the path stays in the gap.
    if (to.rank === from.rank + 1) {
      if (Math.abs(fromCx - toCx) <= ROUTE_EPSILON) return [start, end];
      const midY = (fromBottom + toTop) / 2;
      return [start, { x: fromCx, y: midY }, { x: toCx, y: midY }, end];
    }

    // Further down: leave through the first gap, run down a channel to the right
    // of every box, and enter through the gap above the target. A straight drop
    // here would pass through whatever sits on the ranks in between.
    const below = fromBottom + RANK_GAP / 2;
    const above = toTop - RANK_GAP / 2;
    const at = channel ?? fromRight + CHANNEL_GAP;
    return [
      start,
      { x: fromCx, y: below },
      { x: at, y: below },
      { x: at, y: above },
      { x: toCx, y: above },
      end,
    ];
  }

  // A back-edge: down into the gap below the source, up the channel, and in from
  // below the target. Every segment stays in a gap, so no box is crossed.
  const belowSource = fromBottom + RANK_GAP / 2;
  const belowTarget = toBottom + RANK_GAP / 2;
  const at = channel ?? fromRight + CHANNEL_GAP;
  return [
    { x: fromCx, y: fromBottom },
    { x: fromCx, y: belowSource },
    { x: at, y: belowSource },
    { x: at, y: belowTarget },
    { x: toCx, y: belowTarget },
    { x: toCx, y: toBottom },
  ];
}

export function layoutPlan(plan: DiagramPlan): LaidOutPlan {
  const byId = new Map(plan.nodes.map((node) => [node.id, node]));
  const ids = plan.nodes.map((node) => node.id);
  const rank = assignRanks(ids, plan.edges);
  const columns = orderColumns(ids, plan.edges, rank);

  const sizes = new Map(
    plan.nodes.map((node) => [node.id, measureNode(node.label, node.kind)]),
  );

  const rankWidths = new Map<number, number>();
  for (const [at, list] of columns) {
    const total =
      list.reduce((sum, id) => sum + sizes.get(id)!.width, 0) +
      NODE_GAP * Math.max(0, list.length - 1);
    rankWidths.set(at, total);
  }

  const contentWidth = Math.max(...rankWidths.values());
  const ranks = [...columns.keys()].sort((a, b) => a - b);

  const nodes: LaidOutNode[] = [];
  let y = ARTIFACT_PADDING + HEADER_HEIGHT;

  for (const at of ranks) {
    const list = columns.get(at)!;
    const rowHeight = Math.max(...list.map((id) => sizes.get(id)!.height));
    let x = ARTIFACT_PADDING + (contentWidth - rankWidths.get(at)!) / 2;

    for (const id of list) {
      const size = sizes.get(id)!;
      const node = byId.get(id)!;

      nodes.push({
        ...node,
        x: Math.round(x),
        // Centre shorter boxes against the tallest in their rank.
        y: Math.round(y + (rowHeight - size.height) / 2),
        width: size.width,
        height: size.height,
        rank: at,
      });

      x += size.width + NODE_GAP;
    }

    y += rowHeight + RANK_GAP;
  }

  const lastBottom = Math.max(ARTIFACT_PADDING, y - RANK_GAP);
  const baseRight = nodes.reduce(
    (right, node) => Math.max(right, node.x + node.width),
    ARTIFACT_PADDING,
  );

  // A channel per edge that has to go around the outside, so two back-edges do
  // not draw over each other. Numbered in edge order, which keeps layout
  // deterministic.
  let channels = 0;
  const laidOutNodes = new Map(nodes.map((node) => [node.id, node]));
  const edges: LaidOutEdge[] = plan.edges.map((edge) => {
    const from = laidOutNodes.get(edge.from);
    const to = laidOutNodes.get(edge.to);
    if (!from || !to) return { ...edge, points: [] };

    const channel = needsChannel(from, to)
      ? baseRight + CHANNEL_GAP + channels++ * CHANNEL_STEP
      : undefined;

    return { ...edge, points: routeEdge(from, to, channel, nodes) };
  });

  const routePoints = edges.flatMap((edge) => edge.points);
  const maxRight = routePoints.reduce(
    (right, point) => Math.max(right, point.x),
    baseRight,
  );
  const maxBottom = routePoints.reduce(
    (bottom, point) => Math.max(bottom, point.y),
    lastBottom,
  );

  return {
    title: plan.title,
    nodes,
    edges,
    // A channel sits past the boxes, so the artifact grows to hold it rather than
    // letting the arrow hang outside its own frame.
    width: Math.max(
      contentWidth + ARTIFACT_PADDING * 2,
      maxRight + ARTIFACT_PADDING,
    ),
    height: maxBottom + ARTIFACT_PADDING,
  };
}

/** Anything a frame can be built around: a diagram or a sequence layout. */
export type Sized = { width: number; height: number };

export type PlacedArtifact<T extends Sized = LaidOutPlan> = {
  layout: T;
  /** Top-left, relative to the packed area rather than the scene. */
  x: number;
  y: number;
};

export type PackedArtifacts<T extends Sized = LaidOutPlan> = {
  artifacts: PlacedArtifact<T>[];
  width: number;
  height: number;
};

/**
 * Places several artifacts side by side, wrapping into shelves.
 *
 * Regions are independent by design — a worker draws inside its own frame and
 * never another's — so they only need to not overlap, not to share a grid. A
 * shelf is enough for that, and deterministic, which a force layout is not.
 *
 * `layoutPlan` already includes its own padding, so a frame's reported size is
 * exactly the rectangle this has to keep clear. That is the only thing packing
 * asks of a layout: a sequence diagram is placed by the same shelf as a
 * flowchart, because a region's frame is a rectangle either way.
 */
export function packArtifacts<T extends Sized>(
  layouts: readonly T[],
  options: { maxWidth?: number; gap?: number } = {},
): PackedArtifacts<T> {
  const maxWidth = Math.max(1, options.maxWidth ?? PACK_MAX_WIDTH);
  const gap = Math.max(0, options.gap ?? FRAME_GAP);

  const artifacts: PlacedArtifact<T>[] = [];
  let x = 0;
  let y = 0;
  let shelfHeight = 0;
  let width = 0;

  for (const layout of layouts) {
    // A single artifact wider than the shelf keeps its own row rather than
    // being squashed or pushed to an infinite x.
    if (x > 0 && x + layout.width > maxWidth) {
      y += shelfHeight + gap;
      x = 0;
      shelfHeight = 0;
    }

    artifacts.push({ layout, x, y });
    width = Math.max(width, x + layout.width);
    shelfHeight = Math.max(shelfHeight, layout.height);
    x += layout.width + gap;
  }

  return { artifacts, width, height: y + shelfHeight };
}
