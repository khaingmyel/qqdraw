import { HEADER_HEIGHT } from "./layout.ts";
import {
  plainText,
  splitStatements,
  stripFrontmatter,
} from "./mermaid-text.ts";

/**
 * Reads a Mermaid sequence diagram, and lays it out.
 *
 * A sequence diagram is not a graph. Its vertical axis is time, its horizontal
 * axis is who is talking, and a message is an event rather than an edge — so
 * `DiagramPlan` (nodes ranked by connection) cannot hold one, and forcing it
 * through would produce a picture of a sequence rather than the sequence.
 *
 * Hence a second IR with its own layout. It follows the flowchart's rules: the
 * model writes Mermaid, code owns every coordinate, and anything that cannot be
 * honoured is refused with a line number instead of being silently dropped.
 *
 *   sequenceDiagram
 *   autonumber
 *   actor User
 *   participant Edge as Edge Proxy
 *   User->>+Edge: POST /v1/query
 *   Edge-->>-User: 200 JSON
 *   Note over User,Edge: both sides
 *   alt Token Valid
 *     ...
 *   else Token Expired
 *     ...
 *   end
 *   loop Retry
 *     ...
 *   end
 *
 * Refused by name: `par`, `critical`, `break`, `rect`, `box`, `activate` /
 * `deactivate` (activation is written with `+`/`-` instead), `create`, `destroy`,
 * and the `-x` / `-)` arrow styles.
 */

export const MAX_SEQUENCE_TEXT = 4_000;
export const MAX_SEQUENCE_PARTICIPANTS = 12;
export const MAX_SEQUENCE_ITEMS = 60;
export const MAX_SEQUENCE_LABEL = 96;

export type SequenceParticipantKind = "actor" | "participant";

export type SequenceParticipant = {
  id: string;
  label: string;
  kind: SequenceParticipantKind;
};

export type SequenceMessage = {
  kind: "message";
  from: string;
  to: string;
  label?: string;
  /** `-->>` and `-->` are replies; `->>` and `->` are calls. */
  dashed: boolean;
  /** `+` after the arrow: a bar opens on the receiver. */
  activates: boolean;
  /**
   * `-` after the arrow: the sender's bar closes.
   *
   * Mermaid reads the sign against the sender, not the receiver: the canonical
   * `John-->>-Alice` ends the work John was activated to do, and a reply has no
   * way to end the work of the box it is answering. Reading it the other way
   * round would close a bar the message did not open.
   */
  deactivates: boolean;
  /** Written before the label when `autonumber` is on. */
  number?: number;
};

export type SequenceNote = {
  kind: "note";
  /** One participant, or the pair a note spans. */
  over: string[];
  label: string;
  side: "over" | "left" | "right";
};

export type SequenceSection = { label?: string; items: SequenceItem[] };

export type SequenceFragment = {
  kind: "fragment";
  operator: "alt" | "loop" | "opt";
  /** The first section's guard is the one written next to `alt`. */
  sections: SequenceSection[];
};

export type SequenceItem = SequenceMessage | SequenceNote | SequenceFragment;

export type SequencePlan = {
  title: string;
  participants: SequenceParticipant[];
  items: SequenceItem[];
  autonumber: boolean;
};

export type SequenceOptions = {
  /** Wins over a title written in the text, as in `compileMermaid`. */
  title?: string;
};

export type SequenceParse =
  | { ok: true; plan: SequencePlan }
  | { ok: false; error: string };

/** A syntax problem is a line to report, not a reason to fail a turn. */
class SequenceError extends Error {
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(message);
  }
}

const HEADER = /^sequenceDiagram$/i;
const DECLARE = /^(participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/i;
const MESSAGE =
  /^(.+?)\s*(-->>|->>|-->|->)\s*([+-]?)\s*(.+?)\s*:\s*(.*)$/;
const UNSUPPORTED_ARROW = /^(?:--x|-x|--\)|-\))$/;
const NOTE = /^note\s+(over|left of|right of)\s+([^:]+):\s*(.*)$/i;
const OPEN = /^(alt|loop|opt)(?:\s+(.+))?$/i;
const ELSE = /^else(?:\s+(.+))?$/i;
const ACCESSIBLE_TITLE = /^accTitle\s*:\s*(.+)$/i;
const REFUSED =
  /^(par|critical|break|rect|box|activate|deactivate|create|destroy|links?|properties)\b/i;

/**
 * Whether a Mermaid answer is a sequence diagram, decided from its first
 * statement so the caller can pick a reader without parsing it twice.
 */
export function looksLikeSequence(source: string): boolean {
  const front = stripFrontmatter(source);
  const body = front.ok ? front.body : source;
  const first = splitStatements(body, 0)[0]?.text.trim() ?? "";
  return /^sequenceDiagram\b/i.test(first);
}

export function compileSequence(
  source: string,
  options: SequenceOptions = {},
): SequenceParse {
  if (source.length > MAX_SEQUENCE_TEXT) {
    return {
      ok: false,
      error: `the diagram is too long: ${source.length} > ${MAX_SEQUENCE_TEXT} characters`,
    };
  }

  const front = stripFrontmatter(source);
  if (!front.ok) return front;

  const statements = splitStatements(front.body, front.lineOffset);
  const header = statements[0];
  if (!header || !HEADER.test(header.text.trim())) {
    return {
      ok: false,
      error: `line ${header?.line ?? 1}: a sequence diagram starts with "sequenceDiagram"`,
    };
  }

  const participants: SequenceParticipant[] = [];
  const byId = new Map<string, SequenceParticipant>();
  const root: SequenceSection = { items: [] };
  const stack: {
    fragment: SequenceFragment;
    section: SequenceSection;
    line: number;
  }[] = [];
  let autonumber = false;
  let numbered = 0;
  let accTitle: string | undefined;

  const current = (): SequenceSection =>
    stack.at(-1)?.section ?? root;

  /** A participant used before it is declared exists anyway, as Mermaid does. */
  const touch = (id: string, line: number): void => {
    if (byId.has(id)) return;
    if (participants.length >= MAX_SEQUENCE_PARTICIPANTS) {
      throw new SequenceError(
        line,
        `too many participants: more than ${MAX_SEQUENCE_PARTICIPANTS}`,
      );
    }
    const created: SequenceParticipant = {
      id,
      label: id,
      kind: "participant",
    };
    participants.push(created);
    byId.set(id, created);
  };

  try {
    for (const statement of statements.slice(1)) {
      const text = statement.text.trim();
      const line = statement.line;
      if (text.length === 0) continue;

      if (/^autonumber\b/i.test(text)) {
        // `autonumber off` turns it back off mid-diagram; either way it is a
        // switch, never a message.
        autonumber = !/\boff\b/i.test(text);
        continue;
      }

      const title = ACCESSIBLE_TITLE.exec(text);
      if (title) {
        accTitle = plainText(title[1]!);
        continue;
      }

      const declared = DECLARE.exec(text);
      if (declared) {
        const id = declared[2]!;
        const kind: SequenceParticipantKind =
          declared[1]!.toLowerCase() === "actor" ? "actor" : "participant";
        const label = declared[3] ? plainText(declared[3]) : id;

        const existing = byId.get(id);
        if (existing) {
          // A declaration after a first use adds the words, which is the whole
          // point of `participant X as Something Readable`.
          existing.label = label;
          existing.kind = kind;
        } else {
          touch(id, line);
          byId.set(id, { id, label, kind });
          participants[participants.length - 1] = byId.get(id)!;
        }
        continue;
      }

      const note = NOTE.exec(text);
      if (note) {
        const ids = note[2]!
          .split(",")
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0);
        if (ids.length === 0 || ids.length > 2) {
          throw new SequenceError(
            line,
            "a note sits over one participant or a pair",
          );
        }
        const label = plainText(note[3]!);
        if (label.length === 0) {
          throw new SequenceError(line, "a note needs some words");
        }
        for (const id of ids) touch(id, line);

        const side = note[1]!.toLowerCase();
        current().items.push({
          kind: "note",
          over: ids,
          label: trimLabel(label, line),
          side:
            side === "left of" ? "left" : side === "right of" ? "right" : "over",
        });
        continue;
      }

      const open = OPEN.exec(text);
      if (open) {
        const fragment: SequenceFragment = {
          kind: "fragment",
          operator: open[1]!.toLowerCase() as SequenceFragment["operator"],
          sections: [
            {
              label: open[2] ? trimLabel(plainText(open[2]), line) : undefined,
              items: [],
            },
          ],
        };
        current().items.push(fragment);
        stack.push({ fragment, section: fragment.sections[0]!, line });
        continue;
      }

      const otherwise = ELSE.exec(text);
      if (otherwise) {
        const top = stack.at(-1);
        if (!top) {
          throw new SequenceError(line, `"else" is not inside an "alt"`);
        }
        if (top.fragment.operator !== "alt") {
          throw new SequenceError(
            line,
            `"else" belongs to an "alt", not to a "${top.fragment.operator}"`,
          );
        }
        const section: SequenceSection = {
          label: otherwise[1]
            ? trimLabel(plainText(otherwise[1]), line)
            : undefined,
          items: [],
        };
        top.fragment.sections.push(section);
        top.section = section;
        continue;
      }

      if (/^end$/i.test(text)) {
        if (stack.length === 0) {
          throw new SequenceError(line, `"end" closes nothing`);
        }
        stack.pop();
        continue;
      }

      const refused = REFUSED.exec(text);
      if (refused) {
        throw new SequenceError(
          line,
          `"${refused[1]}" is not supported; write a message, a note, or alt/loop/opt`,
        );
      }

      const message = MESSAGE.exec(text);
      if (!message) {
        const arrow = /^(?:.+?)\s*(--x|-x|--\)|-\))\s*/.exec(text)?.[1];
        throw new SequenceError(
          line,
          arrow
            ? `"${arrow}" arrows are not supported; use ->> or -->>`
            : `could not read "${text}" as a message`,
        );
      }

      const from = message[1]!.trim();
      const to = message[4]!.trim();
      if (UNSUPPORTED_ARROW.test(message[2]!)) {
        throw new SequenceError(
          line,
          `"${message[2]}" arrows are not supported; use ->> or -->>`,
        );
      }
      touch(from, line);
      touch(to, line);

      const label = plainText(message[5]!);
      current().items.push({
        kind: "message",
        from,
        to,
        label: label.length > 0 ? trimLabel(label, line) : undefined,
        dashed: message[2]!.startsWith("--"),
        activates: message[3] === "+",
        deactivates: message[3] === "-",
        ...(autonumber ? { number: ++numbered } : {}),
      });
    }

    const unclosed = stack.at(-1);
    if (unclosed) {
      throw new SequenceError(
        unclosed.line,
        `the "${unclosed.fragment.operator}" is never closed with "end"`,
      );
    }

    const title = options.title ?? front.title ?? accTitle;
    if (!title) return { ok: false, error: "the diagram needs a title" };

    const plan: SequencePlan = { title, participants, items: root.items, autonumber };
    const counted = countItems(root.items);
    if (counted === 0) return { ok: false, error: "the diagram has no messages" };
    if (counted > MAX_SEQUENCE_ITEMS) {
      return {
        ok: false,
        error: `too many items: ${counted} > ${MAX_SEQUENCE_ITEMS}`,
      };
    }
    if (participants.length === 0) {
      return { ok: false, error: "the diagram has no participants" };
    }

    return { ok: true, plan };
  } catch (error) {
    if (error instanceof SequenceError) {
      return { ok: false, error: `line ${error.line}: ${error.message}` };
    }
    throw error;
  }
}

function trimLabel(label: string, line: number): string {
  if (label.length <= MAX_SEQUENCE_LABEL) return label;
  throw new SequenceError(
    line,
    `"${label.slice(0, 24)}…" is longer than ${MAX_SEQUENCE_LABEL} characters`,
  );
}

function countItems(items: readonly SequenceItem[]): number {
  let total = 0;
  for (const item of items) {
    total++;
    if (item.kind === "fragment") {
      for (const section of item.sections) total += countItems(section.items);
    }
  }
  return total;
}

/**
 * Who a fragment touches, which is how wide its frame has to be.
 *
 * A fragment spans the participants used inside it, not the whole diagram: an
 * `alt` between two services should read as a box around those two, and nesting
 * one inside another is then a smaller box inside a bigger one.
 */
function participantsIn(
  fragment: SequenceFragment,
  into: Set<string> = new Set(),
): Set<string> {
  const walk = (items: readonly SequenceItem[]): void => {
    for (const item of items) {
      if (item.kind === "message") {
        into.add(item.from);
        into.add(item.to);
      } else if (item.kind === "note") {
        for (const id of item.over) into.add(id);
      } else {
        for (const section of item.sections) walk(section.items);
      }
    }
  };

  for (const section of fragment.sections) walk(section.items);
  return into;
}

/** Everything the builder needs, in scene-free coordinates. */
export type LaidOutSequence = {
  title: string;
  width: number;
  height: number;
  participants: (SequenceParticipant & {
    x: number;
    y: number;
    width: number;
    height: number;
    /** The centre line every message touches. */
    lifeline: number;
  })[];
  messages: {
    from: string;
    to: string;
    label?: string;
    number?: number;
    dashed: boolean;
    y: number;
    x1: number;
    x2: number;
  }[];
  notes: { x: number; y: number; width: number; height: number; label: string; lines: number }[];
  fragments: {
    operator: SequenceFragment["operator"];
    /** The tab in the top-left: the operator plus the first section's guard. */
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
    /** `else` boundaries, drawn as a dashed rule with their words beside it. */
    dividers: { label?: string; y: number }[];
  }[];
  /** Activation bars, in the order they closed. */
  bars: { x: number; y: number; width: number; height: number }[];
  lifelines: { x: number; y: number; height: number }[];
};

const SIDE = 24;
const PARTICIPANT_MIN_WIDTH = 132;
const PARTICIPANT_HEIGHT = 44;
const PARTICIPANT_GAP = 56;
const TOP_GAP = 22;
/** Room between the participant boxes and the first message. */
const FIRST_ROW = 44;
const MESSAGE_ROW = 48;
const NOTE_GAP = 10;
const FRAGMENT_HEADER = 30;
const FRAGMENT_PAD = 12;
/** How much a nested fragment shrinks its box on each side. */
const FRAGMENT_INDENT = 14;
const BOTTOM_PAD = 32;
const NOTE_PAD = 12;
const NOTE_MIN_WIDTH = 120;
const NOTE_MAX_WIDTH = 240;
const NOTE_LINE = 15;
const NOTE_FONT = 12;
const LABEL_FONT = 16;
const CHAR_WIDTH = 0.55;

function measure(label: string, fontSize: number): number {
  return label.length * fontSize * CHAR_WIDTH;
}

export function layoutSequence(plan: SequencePlan): LaidOutSequence {
  const widths = plan.participants.map((participant) =>
    Math.max(
      PARTICIPANT_MIN_WIDTH,
      Math.ceil(measure(participant.label, LABEL_FONT)) + 36,
    ),
  );

  const contentWidth =
    widths.reduce((sum, width) => sum + width, 0) +
    PARTICIPANT_GAP * Math.max(0, widths.length - 1);

  const participants: LaidOutSequence["participants"] = [];
  let left = SIDE;
  plan.participants.forEach((participant, index) => {
    const width = widths[index]!;
    participants.push({
      ...participant,
      x: left,
      y: HEADER_HEIGHT + TOP_GAP,
      width,
      height: PARTICIPANT_HEIGHT,
      lifeline: Math.round(left + width / 2),
    });
    left += width + PARTICIPANT_GAP;
  });

  const column = new Map(participants.map((entry) => [entry.id, entry]));
  const boxBottom = HEADER_HEIGHT + TOP_GAP + PARTICIPANT_HEIGHT;
  let y = boxBottom + FIRST_ROW;

  const messages: LaidOutSequence["messages"] = [];
  const notes: LaidOutSequence["notes"] = [];
  const fragments: LaidOutSequence["fragments"] = [];
  const bars: LaidOutSequence["bars"] = [];
  /** Which participant's bar is open, and where it started. */
  const open = new Map<string, number[]>();

  const closeBar = (id: string, at: number): void => {
    const starts = open.get(id);
    const start = starts?.pop();
    if (start === undefined) return;
    const bar = column.get(id);
    if (!bar) return;
    bars.push({
      x: bar.lifeline - 5,
      y: Math.round(start),
      width: 10,
      height: Math.max(16, Math.round(at - start)),
    });
  };

  const walk = (items: readonly SequenceItem[], depth: number): void => {
    for (const item of items) {
      if (item.kind === "message") {
        const from = column.get(item.from);
        const to = column.get(item.to);
        if (!from || !to) continue;

        messages.push({
          from: item.from,
          to: item.to,
          label: item.label,
          number: item.number,
          dashed: item.dashed,
          y: Math.round(y),
          x1: from.lifeline,
          x2: to.lifeline,
        });

        // A `+` opens a bar at this row; a `-` closes the sender's, which is
        // exactly how the text reads: the message ends the work it started.
        if (item.activates) {
          const starts = open.get(item.to) ?? [];
          starts.push(y);
          open.set(item.to, starts);
        }
        if (item.deactivates) closeBar(item.from, y);

        y += MESSAGE_ROW;
        continue;
      }

      if (item.kind === "note") {
        // A note is measured before it is placed: `left of` and `right of` hang
        // off a lifeline, and `over` sits on one or between a pair.
        const width = Math.min(
          NOTE_MAX_WIDTH,
          Math.max(NOTE_MIN_WIDTH, Math.ceil(measure(item.label, NOTE_FONT)) + NOTE_PAD * 2),
        );
        const inner = Math.max(1, width - NOTE_PAD * 2);
        const lines = Math.max(1, Math.ceil(measure(item.label, NOTE_FONT) / inner));
        const height = NOTE_PAD * 2 + lines * NOTE_LINE;

        const first = column.get(item.over[0]!);
        const second = item.over[1] ? column.get(item.over[1]) : undefined;
        if (!first) continue;

        let x: number;
        if (item.side === "left") x = first.lifeline - width - 8;
        else if (item.side === "right") x = first.lifeline + 8;
        else if (second) {
          const a = Math.min(first.lifeline, second.lifeline);
          const b = Math.max(first.lifeline, second.lifeline);
          x = (a + b) / 2 - width / 2;
        } else x = first.lifeline - width / 2;

        notes.push({
          x: Math.round(Math.max(SIDE / 2, x)),
          y: Math.round(y - 8),
          width,
          height,
          label: item.label,
          lines,
        });
        y += height + NOTE_GAP;
        continue;
      }

      // A fragment: a box around the participants it touches, opened before its
      // first row so the tab has room and closed after its last.
      const used = [...participantsIn(item)]
        .map((id) => column.get(id))
        .filter((entry) => entry !== undefined);

      const inset = FRAGMENT_INDENT * depth;
      const from = used.length > 0
        ? Math.min(...used.map((entry) => entry.x))
        : SIDE;
      const to = used.length > 0
        ? Math.max(...used.map((entry) => entry.x + entry.width))
        : contentWidth;
      const x = Math.max(SIDE / 2, from - 8 + inset);
      const right = Math.max(x + 80, to + 8 - inset);

      const top = y - FRAGMENT_PAD;
      const first = item.sections[0]?.label;
      const fragment: LaidOutSequence["fragments"][number] = {
        operator: item.operator,
        label: first ? `${item.operator} ${first}` : item.operator,
        x: Math.round(x),
        y: Math.round(top),
        width: Math.round(right - x),
        height: 0,
        dividers: [],
      };
      fragments.push(fragment);

      y += FRAGMENT_HEADER;

      item.sections.forEach((section, index) => {
        if (index > 0) {
          fragment.dividers.push({
            label: section.label,
            y: Math.round(y),
          });
          y += FRAGMENT_HEADER / 2;
        }
        walk(section.items, depth + 1);
      });

      fragment.height = Math.round(y + FRAGMENT_PAD - top);
      y += FRAGMENT_PAD;
    }
  };

  walk(plan.items, 0);

  // Anything still open at the end runs to the bottom: a bar is a period of
  // work, and a period that never says it closed is still going.
  const contentBottom = Math.max(boxBottom + FIRST_ROW, y - MESSAGE_ROW / 2);
  for (const id of [...open.keys()]) closeBar(id, contentBottom);

  const height = Math.round(contentBottom + BOTTOM_PAD);

  return {
    title: plan.title,
    width: Math.round(contentWidth + SIDE * 2),
    height,
    participants,
    messages,
    notes,
    fragments,
    bars,
    lifelines: participants.map((participant) => ({
      x: participant.lifeline,
      y: boxBottom,
      height: Math.round(contentBottom - boxBottom),
    })),
  };
}
