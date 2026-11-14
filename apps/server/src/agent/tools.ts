/**
 * What the planner can be asked to make, named once.
 *
 * This is the vocabulary the brief chooses from, and it is deliberately short:
 * one entry per thing there is a builder for. A tool named here before its
 * builder exists is a hint towards an answer the server cannot draw, which is a
 * failed turn and a repair round trip — so the list grows with the builders, not
 * with ambition.
 *
 * The description is the Choice's criteria. That is why each one is written as
 * "what the request describes" rather than "what to do about it": the judge is
 * asked what it can see in the words, and code decides what that means.
 */

export type ToolId = "scaffold" | "diagram" | "math" | "sketch" | "edit";

export type ToolOption = {
  id: ToolId;
  /** The name the hint uses, and the article the sentence is built from. */
  name: string;
  description: string;
  /** The mode the planner answers in. A tool is a choice; a mode is a field. */
  mode: "scaffold" | "diagram" | "sketch" | "edit";
  /** What the answer holds, when the mode alone does not say. */
  detail?: string;
};

export const TOOLS: readonly ToolOption[] = [
  {
    id: "scaffold",
    name: "planning scaffold",
    description:
      "A place for thinking that does not exist yet: a retro, a board of ideas, a 2×2 to sort things into, a mind map, a roadmap, a plan laid out in stages, a set of things grouped, a problem chased to its root cause, options compared. The picture is boxes to fill in, not a picture of a system.",
    mode: "scaffold",
  },
  {
    id: "diagram",
    name: "diagram",
    description:
      "A system, a process, an outline or a set of steps: parts and the relationships between them, messages over time, things that hold data, one thing moving between conditions. An architecture, a flow, a schema, a lifecycle.",
    mode: "diagram",
  },
  {
    id: "math",
    name: "worked calculation",
    description:
      "A quantity worked out line by line: an equation to solve, a formula to derive, an integral, a proof, a value to compute. The thing asked for is the numbers and the steps that produce them.",
    mode: "diagram",
    detail: 'one region holding "math"',
  },
  {
    id: "sketch",
    name: "picture",
    description:
      "A thing a person would draw: a shape, an object, a scene, a figure, a table, a sticky note, a few words of handwriting. A cat, a sun over clouds, a big circle in the middle, a timetable, a note on the board saying buy milk.",
    mode: "sketch",
  },
  {
    id: "edit",
    name: "change to the board",
    description:
      "A change to something already drawn rather than something new: make it bigger, move it, colour it, rename it, delete it. The request points at what is already there.",
    mode: "edit",
  },
];

export function toolOption(id: ToolId): ToolOption {
  return TOOLS.find((entry) => entry.id === id)!;
}

export function isTool(value: string): value is ToolId {
  return TOOLS.some((entry) => entry.id === value);
}

/**
 * The one line the planner reads about the tool it should answer with.
 *
 * A hint rather than an instruction, and it says so, for the same reason the
 * dialect hint does: the planner can see the request and the board, and this can
 * only see the words. The escape clause is what stops a request that plainly
 * asks for something else from being bent to match a judgement about a sentence.
 */
export function toolHintText(tool: ToolId): string {
  const meta = toolOption(tool);
  const article = /^[aeiou]/i.test(meta.name) ? "an" : "a";
  const holds = meta.detail ? `, ${meta.detail}` : "";

  return `Tool hint: this reads as ${article} ${meta.name}. Answer in mode "${meta.mode}"${holds} unless the request plainly says otherwise.`;
}
