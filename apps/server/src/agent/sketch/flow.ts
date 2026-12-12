/**
 * Lays out actions that share an anchor but not a position.
 *
 * Kept apart from the resolver because it is a single question — where does an
 * unplaced list go — answered from sizes alone, before anything is drawn.
 */
import type { Point } from "../run.ts";
import type { SketchAction, SketchAnchor } from "../sketch-parse.ts";
import { centreFor, rectFor, textSizeOf } from "./geometry.ts";
import { EDGE_PAD } from "./style.ts";
import type { SketchViewport } from "./types.ts";

/** Gap between items code lays out on a model's behalf. */
const FLOW_GAP = 16;

type FlowItem = {
  index: number;
  width: number;
  height: number;
  /** True when the action named no placement at all, not even an anchor. */
  unplaced: boolean;
};

const rowWidth = (cells: readonly FlowItem[]): number =>
  cells.reduce((sum, cell) => sum + cell.width, 0) + FLOW_GAP * (cells.length - 1);

const rowHeight = (cells: readonly FlowItem[]): number =>
  Math.max(...cells.map((cell) => cell.height));

/**
 * Places actions that share an anchor but not a position.
 *
 * A model asked for a table sometimes answers with a pile of bare items. Every
 * action without a placement resolves to the same point, so a grid of eighteen
 * cells arrives as eighteen labels on top of each other inside a frame the size
 * of one cell — which is what "a periodic table" looked like. Code is the side
 * that knows how to lay a set of items out, so a group that is plainly a list
 * gets rows around its anchor instead of one point.
 *
 * Deliberately conservative, because overlapping on purpose is how a drawing is
 * composed: one unplaced action keeps the centre ("draw a circle"), a rotated
 * shape is left alone (a sun's rays all share one point and an angle), and a
 * pair that names an anchor means what it says. Only two or more with no
 * placement at all, or three or more sharing an anchor, are flowed.
 */
export function flowPlacements(
  actions: readonly SketchAction[],
  viewport: SketchViewport,
): Map<number, Point> {
  const groups = new Map<SketchAnchor, FlowItem[]>();

  for (const [index, action] of actions.entries()) {
    if (action.op !== "shape" && action.op !== "text") continue;
    if (action.angle !== undefined) continue;
    if (action.at?.x !== undefined || action.at?.y !== undefined) continue;

    const size =
      action.op === "shape" ? rectFor(action, viewport) : textSizeOf(action, viewport);
    const anchor = action.at?.anchor ?? "center";
    const list = groups.get(anchor) ?? [];
    list.push({
      index,
      width: size.width,
      height: size.height,
      unplaced: action.at === undefined,
    });
    groups.set(anchor, list);
  }

  const placements = new Map<number, Point>();
  const limit = Math.max(64, viewport.width - EDGE_PAD * 2);

  for (const [anchor, items] of groups) {
    const unplaced = items.filter((item) => item.unplaced).length;
    if (items.length < 2 || (items.length < 3 && unplaced < 2)) continue;

    const rows: FlowItem[][] = [];
    let row: FlowItem[] = [];
    let width = 0;

    for (const item of items) {
      const cell = { ...item, width: Math.min(item.width, limit) };
      const extra = row.length === 0 ? cell.width : FLOW_GAP + cell.width;
      if (row.length > 0 && width + extra > limit) {
        rows.push(row);
        row = [];
        width = 0;
      }
      row.push(cell);
      width += row.length === 1 ? cell.width : FLOW_GAP + cell.width;
    }
    if (row.length > 0) rows.push(row);

    const total =
      rows.reduce((sum, cells) => sum + rowHeight(cells), 0) +
      FLOW_GAP * (rows.length - 1);

    const centre = centreFor({ anchor }, viewport);
    let y = centre.y - total / 2;

    for (const cells of rows) {
      // Each row is centred on the anchor, so a short last row does not hang off
      // one side of the group.
      let x = centre.x - rowWidth(cells) / 2;
      for (const cell of cells) {
        placements.set(cell.index, { x: x + cell.width / 2, y: y + rowHeight(cells) / 2 });
        x += cell.width + FLOW_GAP;
      }
      y += rowHeight(cells) + FLOW_GAP;
    }
  }

  return placements;
}
