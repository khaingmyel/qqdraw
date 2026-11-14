import {
  isMarkerKind,
  type DiagramPlan,
  type PlanEdge,
  type PlanGroup,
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

/**
 * A boundary and the box it is drawn in, in artifact coordinates.
 *
 * `depth` is how many boundaries are outside this one: 0 is the outermost. The
 * builder uses it to draw a nested boundary more lightly than its parent, and the
 * label inset depends on it, so the two never collide.
 */
export type LaidOutGroup = PlanGroup & {
  depth: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type LaidOutPlan = {
  title: string;
  /** In draw order: top rank first, left to right, so a reveal reads downwards. */
  nodes: LaidOutNode[];
  edges: LaidOutEdge[];
  /**
   * Boundaries, outermost first, so a container is drawn before its contents.
   * Empty when the diagram is not about where things run.
   */
  groups: LaidOutGroup[];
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

/** Clearance between a boundary's edge and the things inside it. */
export const GROUP_PAD = 28;
/**
 * How much less room each level inwards leaves its contents.
 *
 * The outermost boundary pads the most, so a parent's rectangle always encloses
 * its children's with clearance left over — the nesting is then visible rather
 * than implied by two lines sharing an edge.
 */
const GROUP_INSET_STEP = 7;
/** Below this a boundary's margin stops shrinking: a border needs a border. */
const MIN_GROUP_PAD = 8;
/** Room inside a boundary's top edge for the words that name it. */
export const GROUP_HEADER = 26;

/**
 * Extra room between two columns that sit in different boundaries.
 *
 * `NODE_GAP` is enough between two boxes, but not between two rectangles drawn
 * round them: each pushes out by its own padding, so a gap that looks right for
 * the boxes makes the boundaries overlap. Two paddings is the distance at which
 * they do not.
 */
const GROUP_GUTTER = GROUP_PAD * 2;

/** Extra room between two ranks when the diagram has boundaries in it. */
const GROUP_ROW_GUTTER = 26;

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
  const groups = plan.groups ?? [];
  const parentOf = new Map(groups.map((group) => [group.id, group.parent]));
  const rank = assignRanks(ids, plan.edges);
  const columns = clusterByGroup(
    orderColumns(ids, plan.edges, rank),
    byId,
    parentOf,
  );

  const sizes = new Map(
    plan.nodes.map((node) => [node.id, measureNode(node.label, node.kind)]),
  );

  const ranks = [...columns.keys()].sort((a, b) => a - b);
  const hasLoose = plan.nodes.some((node) => node.group === undefined);
  const bandIds: (string | null)[] = [
    null,
    ...(hasLoose ? [LOOSE] : []),
    ...groups.map((group) => group.id),
  ];
  const keyOf = (item: BandItem): string => `${item.kind}:${item.id}`;

  // Two boxes inside one boundary need only the usual gap; anything involving a
  // boundary needs room for both rectangles between them.
  const gapBetween = (a: BandItem, b: BandItem): number =>
    a.kind === "node" && b.kind === "node" ? NODE_GAP : NODE_GAP + GROUP_GUTTER;

  const widths = new Map<string | null, number>();
  const itemWidth = (item: BandItem): number =>
    item.kind === "node" ? sizes.get(item.id)!.width : widths.get(item.id)!;

  const rowWidth = (items: readonly BandItem[]): number => {
    let total = 0;
    items.forEach((item, index) => {
      total += itemWidth(item);
      if (index > 0) total += gapBetween(items[index - 1]!, item);
    });
    return total;
  };

  /**
   * Every direct item of a band, in one order for the whole diagram.
   *
   * Boxes come before the boundaries nested in them, which is the order the bands
   * themselves sort in — so a boundary's slot and a rank's own order never
   * disagree about what comes first.
   */
  const childrenCache = new Map<string | null, BandItem[]>();
  const childrenOf = (band: string | null): BandItem[] => {
    const cached = childrenCache.get(band);
    if (cached) return cached;

    const seen = new Set<string>();
    const items: BandItem[] = [];
    for (const at of ranks) {
      for (const item of itemsIn(band, columns.get(at)!, byId, parentOf)) {
        if (seen.has(keyOf(item))) continue;
        seen.add(keyOf(item));
        items.push(item);
      }
    }

    const ordered = [
      ...items.filter((item) => item.kind === "node"),
      ...items.filter((item) => item.kind === "group"),
    ];
    childrenCache.set(band, ordered);
    return ordered;
  };

  // Deepest first, because a boundary's width is the sum of its children's.
  const deepestFirst = [...bandIds].sort(
    (a, b) => bandDepth(b, parentOf) - bandDepth(a, parentOf),
  );

  for (const band of deepestFirst) {
    const children = childrenOf(band);
    let width = 0;

    for (const at of ranks) {
      const present = new Set(
        itemsIn(band, columns.get(at)!, byId, parentOf).map(keyOf),
      );
      width = Math.max(
        width,
        rowWidth(children.filter((child) => present.has(keyOf(child)))),
      );
    }

    widths.set(band, width);
  }

  const contentWidth = widths.get(null)!;

  const nodes: LaidOutNode[] = [];
  let y = ARTIFACT_PADDING + HEADER_HEIGHT;
  // A boundary pushes out past its contents, so ranks sit further apart when
  // there are any: the alternative is two sibling boundaries touching.
  const rankGap = groups.length > 0 ? RANK_GAP + GROUP_ROW_GUTTER : RANK_GAP;

  for (const at of ranks) {
    const list = columns.get(at)!;
    const rowHeight = Math.max(...list.map((id) => sizes.get(id)!.height));

    const place = (band: string | null, x: number): void => {
      const children = childrenOf(band);
      const present = itemsIn(band, list, byId, parentOf);
      if (children.length === 0 || present.length === 0) return;

      const emit = (item: BandItem, atX: number): void => {
        if (item.kind === "group") {
          place(item.id, atX);
          return;
        }

        const size = sizes.get(item.id)!;
        nodes.push({
          ...byId.get(item.id)!,
          x: Math.round(atX),
          // Centre shorter boxes against the tallest in their rank.
          y: Math.round(y + (rowHeight - size.height) / 2),
          width: size.width,
          height: size.height,
          rank: at,
        });
      };

      // A boundary keeps its slot whether or not it reaches this rank. A slot
      // that closed up would put a boundary in one place on one rank and
      // somewhere else on the next, and two sibling boundaries would then cross.
      if (children.some((child) => child.kind === "group")) {
        const presentKeys = new Set(present.map(keyOf));
        let cursor = x;

        children.forEach((child, index) => {
          if (index > 0) cursor += gapBetween(children[index - 1]!, child);
          if (presentKeys.has(keyOf(child))) emit(child, cursor);
          cursor += itemWidth(child);
        });

        return;
      }

      // Boxes only, so the rank is centred in its slot and the diagram still
      // reads as a pyramid rather than hugging the left edge.
      let cursor = x + (widths.get(band)! - rowWidth(present)) / 2;

      present.forEach((child, index) => {
        if (index > 0) cursor += gapBetween(present[index - 1]!, child);
        emit(child, cursor);
        cursor += itemWidth(child);
      });
    };

    place(null, ARTIFACT_PADDING);
    y += rowHeight + rankGap;
  }

  const lastBottom = Math.max(ARTIFACT_PADDING, y - rankGap);

  // Boundaries are measured after their contents, because a boundary is drawn
  // around them: a parent takes in its children's rectangles as one thing.
  const groupBoxes = placeGroups(groups, parentOf, nodes);

  // A boundary sticks out past what it holds, so the artifact shifts to leave it
  // the same margin a node gets. Both offsets are zero without boundaries,
  // because the nodes already start at the padding.
  const boxes = [...groupBoxes.values()];
  const dx = Math.max(
    0,
    ARTIFACT_PADDING - Math.min(ARTIFACT_PADDING, ...boxes.map((box) => box.x)),
  );
  const dy = Math.max(
    0,
    ARTIFACT_PADDING +
      HEADER_HEIGHT -
      Math.min(ARTIFACT_PADDING + HEADER_HEIGHT, ...boxes.map((box) => box.y)),
  );

  if (dx !== 0 || dy !== 0) {
    for (const node of nodes) {
      node.x += dx;
      node.y += dy;
    }
    for (const box of groupBoxes.values()) {
      box.x += dx;
      box.y += dy;
    }
  }

  const baseRight = boxes.reduce(
    (right, box) => Math.max(right, box.x + box.width),
    nodes.reduce(
      (right, node) => Math.max(right, node.x + node.width),
      ARTIFACT_PADDING,
    ),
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
    boxes.reduce(
      (bottom, box) => Math.max(bottom, box.y + box.height),
      lastBottom,
    ),
  );

  return {
    title: plan.title,
    nodes,
    edges,
    groups: [...groupBoxes.values()],
    // A channel sits past the boxes, so the artifact grows to hold it rather than
    // letting the arrow hang outside its own frame.
    width: Math.max(
      contentWidth + ARTIFACT_PADDING * 2,
      maxRight + ARTIFACT_PADDING,
    ),
    height: maxBottom + ARTIFACT_PADDING,
  };
}

/**
 * One thing at a level of the boundary tree: a box, or a boundary holding more.
 *
 * The layout places boxes by descending this tree rather than by walking a flat
 * rank: it is what gives a boundary one column range for the whole diagram, so
 * two sibling boundaries can never cross.
 */
type BandItem = { kind: "node"; id: string } | { kind: "group"; id: string };

/**
 * The band holding everything that is inside no boundary.
 *
 * Empty on purpose: a group id is never empty, so the one id that cannot name a
 * boundary is the one that means "outside them all". Without it every ungrouped
 * box would take a column of its own, and a diagram whose only outsiders are a
 * customer and an API would be two thirds empty space.
 */
const LOOSE = "";

/** How many boundaries sit outside this one. The root band is -1, so it sorts
 *  last: its width is the sum of everything, which must be known first. */
function bandDepth(
  band: string | null,
  parentOf: ReadonlyMap<string, string | null>,
): number {
  if (band === null) return -1;
  if (band === LOOSE) return 0;

  let depth = 0;
  let cursor = parentOf.get(band) ?? null;
  while (cursor !== null && depth < 32) {
    depth++;
    cursor = parentOf.get(cursor) ?? null;
  }
  return depth;
}

/**
 * Which of `band`'s direct children holds this node, if any.
 *
 * The root band holds every ungrouped node and every outermost boundary; a
 * boundary holds its own boxes and the boundaries nested in it.
 */
function itemUnder(
  nodeId: string,
  band: string | null,
  byId: ReadonlyMap<string, PlanNode>,
  parentOf: ReadonlyMap<string, string | null>,
): BandItem | undefined {
  const group = byId.get(nodeId)?.group ?? null;

  if (group === null) {
    if (band === null) return { kind: "group", id: LOOSE };
    return band === LOOSE ? { kind: "node", id: nodeId } : undefined;
  }

  // A box belongs to its innermost boundary, so that is the first case: the
  // boundary we are asking about is the one it names.
  if (group === band) return { kind: "node", id: nodeId };

  let cursor: string | null = group;
  while (cursor !== null) {
    const parent: string | null = parentOf.get(cursor) ?? null;
    if (parent === band) return { kind: "group", id: cursor };
    cursor = parent;
  }

  return undefined;
}

/** One band's direct items in one rank, left to right, each listed once. */
function itemsIn(
  band: string | null,
  list: readonly string[],
  byId: ReadonlyMap<string, PlanNode>,
  parentOf: ReadonlyMap<string, string | null>,
): BandItem[] {
  const items: BandItem[] = [];
  const seen = new Set<string>();

  for (const id of list) {
    const item = itemUnder(id, band, byId, parentOf);
    if (!item) continue;

    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }

  return items;
}

/**
 * Groups each rank's boxes by the boundary they sit in.
 *
 * A rank's order comes from crossing reduction, which knows nothing about
 * boundaries. Left alone it will happily interleave two subnets, and a rectangle
 * drawn round each would then have to cross the other — the picture would claim
 * one box is inside both. So after ordering, each rank is refined by boundary:
 * a group's boxes become contiguous, and nested groups cluster inside parents.
 *
 * The band of a box is the chain of boundaries it sits in, numbered by first
 * appearance, so siblings cluster in the order they were first met and the
 * comparison stays stable. A box in no boundary has the empty band, which sorts
 * before any boundary, and never splits one in two.
 */
function clusterByGroup(
  columns: Map<number, string[]>,
  byId: ReadonlyMap<string, PlanNode>,
  parentOf: ReadonlyMap<string, string | null>,
): Map<number, string[]> {
  const ranks = [...columns.keys()].sort((a, b) => a - b);
  const sibling = new Map<string, number>();
  const nextSibling = new Map<string | null, number>();

  // Numbered by first appearance, walking each box's chain from the root down, so
  // a parent always has its slot before its children are numbered under it.
  for (const at of ranks) {
    for (const id of columns.get(at)!) {
      const chain: string[] = [];
      let cursor = byId.get(id)?.group ?? null;
      while (cursor !== null) {
        chain.push(cursor);
        cursor = parentOf.get(cursor) ?? null;
      }

      for (const group of chain.reverse()) {
        if (sibling.has(group)) continue;
        const parent = parentOf.get(group) ?? null;
        const next = nextSibling.get(parent) ?? 0;
        sibling.set(group, next);
        nextSibling.set(parent, next + 1);
      }
    }
  }

  const bandOf = (id: string): number[] => {
    const band: number[] = [];
    let cursor = byId.get(id)?.group ?? null;
    while (cursor !== null) {
      band.unshift(sibling.get(cursor) ?? 0);
      cursor = parentOf.get(cursor) ?? null;
    }
    return band;
  };

  const clustered = new Map<number, string[]>();
  for (const [at, list] of columns) {
    const bands = new Map(list.map((id) => [id, bandOf(id)]));
    clustered.set(
      at,
      // Stable, so boxes inside one band keep the order crossing reduction found.
      [...list].sort((a, b) => compareBands(bands.get(a)!, bands.get(b)!)),
    );
  }

  return clustered;
}

function compareBands(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    if (a[index] !== b[index]) return a[index]! - b[index]!;
  }
  return a.length - b.length;
}

/**
 * The box around each boundary's contents, deepest first.
 *
 * A boundary with nothing in it is dropped rather than drawn: an empty rectangle
 * claims a place on the board and says nothing, and a model that opens one and
 * forgets to fill it should cost a border, not a region.
 */
function placeGroups(
  groups: readonly PlanGroup[],
  parentOf: ReadonlyMap<string, string | null>,
  nodes: readonly LaidOutNode[],
): Map<string, LaidOutGroup> {
  const boxes = new Map<string, LaidOutGroup>();
  const deepestFirst = [...groups].sort(
    (a, b) => bandDepth(b.id, parentOf) - bandDepth(a.id, parentOf),
  );

  for (const group of deepestFirst) {
    const depth = bandDepth(group.id, parentOf);
    const pad = Math.max(MIN_GROUP_PAD, GROUP_PAD - depth * GROUP_INSET_STEP);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let filled = false;

    const include = (box: { x: number; y: number; width: number; height: number }) => {
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
      maxY = Math.max(maxY, box.y + box.height);
      filled = true;
    };

    for (const node of nodes) if (node.group === group.id) include(node);
    for (const box of boxes.values()) {
      if (box.parent === group.id) include(box);
    }

    if (!filled) continue;

    boxes.set(group.id, {
      ...group,
      depth,
      x: Math.round(minX - pad),
      y: Math.round(minY - pad - GROUP_HEADER),
      width: Math.round(maxX - minX + pad * 2),
      height: Math.round(maxY - minY + pad * 2 + GROUP_HEADER),
    });
  }

  // Outermost first, which is also painter's order: a container behind its parts.
  return new Map(
    [...boxes.entries()].sort(
      (a, b) =>
        a[1].depth - b[1].depth || a[1].y - b[1].y || a[1].x - b[1].x,
    ),
  );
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
