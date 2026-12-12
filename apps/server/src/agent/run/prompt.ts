import type { SceneElement } from "@qqdraw/shared";
import {
  editCandidates,
  inventoryText,
  type EditCandidate,
} from "../edit.ts";
import type { AgentBoard } from "../staging.ts";

/** What the planner is asked against: the board as it stands right now. */
export type BoardContext = {
  elements: readonly SceneElement[];
  candidates: EditCandidate[];
  boardInventory: string | undefined;
};

/** Reads the board a turn is asked against. */
export function readBoardContext(
  board: AgentBoard,
  selection: readonly string[] | undefined,
): BoardContext {
  // The board as it stands, with a handle per element. Built before asking
  // so the model can name what is already there; an empty board simply
  // leaves the inventory out, which is how a drawing request stays a
  // drawing request.
  const elements = board.elements?.() ?? [];
  const candidates = editCandidates(elements, selection ?? []);
  const boardInventory =
    candidates.length > 0 ? inventoryText(candidates) : undefined;

  return { elements, candidates, boardInventory };
}
