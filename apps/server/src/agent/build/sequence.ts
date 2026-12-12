import type { SceneElement } from "@qqdraw/shared";
import type { LaidOutSequence } from "../sequence.ts";
import {
  element,
  roundedOrNull,
  textElement,
  wrappedLines,
  type Bound,
} from "./elements.ts";
import { buildFrame } from "./frames.ts";
import { buildHeader } from "./header.ts";
import { assignIndices, frameIdFor, frameIndexFor } from "./indices.ts";
import {
  BAR_FILL,
  EDGE_FONT_SIZE,
  EDGE_STROKE,
  FRAGMENT_FONT_SIZE,
  FRAGMENT_STROKE,
  LIFELINE_STROKE,
  LINE_HEIGHT,
  NODE_FONT_SIZE,
  NODE_STROKE,
  NODE_STYLES,
} from "./style.ts";
import type { BuildOptions } from "./types.ts";

/**
 * A diagram whose vertical axis is time.
 *
 * Emission order is paint order, and it is also the reveal order: the heading and
 * the participants first, so a reader knows who is talking; then the frames the
 * conversation happens inside, the lifelines it runs along, and only then the
 * messages themselves. Arrows revealed first would read as answers arriving
 * before their questions.
 */
export function buildSequence(
  layout: LaidOutSequence,
  options: BuildOptions,
): SceneElement[] {
  const part = options.part ?? "all";
  if (part === "frame") return [buildFrame(layout, options)];

  const now = options.now ?? Date.now();
  const { requestId, workerId, by, originX, originY } = options;
  const frameId = frameIdFor(requestId, options.regionId ?? workerId);
  const prefix = `${requestId}-${workerId}`;
  const customData = { qqdraw: { agent: { requestId, workerId, by } } };

  const elements: SceneElement[] = part === "all" ? [buildFrame(layout, options)] : [];
  const bound = new Map<string, Bound[]>();
  const bind = (targetId: string, entry: Bound): void => {
    const list = bound.get(targetId) ?? [];
    list.push(entry);
    bound.set(targetId, list);
  };

  buildHeader(elements, layout, options, frameId, customData, now);

  // Participants. An actor is a person; everyone else is a box.
  for (const participant of layout.participants) {
    const style = NODE_STYLES[participant.kind === "actor" ? "actor" : "service"];
    const shapeId = `${prefix}-p-${participant.id}`;
    const textId = `${prefix}-pt-${participant.id}`;

    elements.push(
      element({
        id: shapeId,
        type: style.shape,
        x: originX + participant.x,
        y: originY + participant.y,
        width: participant.width,
        height: participant.height,
        strokeColor: NODE_STROKE,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.dashed ? "dashed" : "solid",
        backgroundColor: style.fill,
        roundness: roundedOrNull(style),
        frameId,
        customData,
        now,
      }),
    );

    const innerWidth = Math.max(1, participant.width - 20);
    const textHeight =
      wrappedLines(participant.label, innerWidth) * NODE_FONT_SIZE * LINE_HEIGHT;

    elements.push(
      textElement(
        {
          id: textId,
          x: originX + participant.x + 10,
          y: originY + participant.y + (participant.height - textHeight) / 2,
          width: innerWidth,
          height: textHeight,
          text: participant.label,
          fontSize: NODE_FONT_SIZE,
          align: "center",
          containerId: shapeId,
          strokeColor: NODE_STROKE,
        },
        frameId,
        customData,
        now,
      ),
    );
    bind(shapeId, { id: textId, type: "text" });
  }

  // Fragments sit behind everything drawn inside them, so a border never crosses
  // an arrow. The tab marks the operator and its first guard.
  for (const [index, fragment] of layout.fragments.entries()) {
    const base = `${prefix}-f-${index}`;
    const tabWidth = Math.min(
      fragment.width,
      Math.max(
        48,
        Math.round(fragment.label.length * FRAGMENT_FONT_SIZE * 0.55) + 16,
      ),
    );
    const tabHeight = 20;

    elements.push(
      element({
        id: `${base}-box`,
        type: "rectangle",
        x: originX + fragment.x,
        y: originY + fragment.y,
        width: fragment.width,
        height: fragment.height,
        strokeColor: FRAGMENT_STROKE,
        strokeWidth: 1,
        frameId,
        customData,
        now,
      }),
      element({
        id: `${base}-tab`,
        type: "rectangle",
        x: originX + fragment.x,
        y: originY + fragment.y,
        width: tabWidth,
        height: tabHeight,
        strokeColor: FRAGMENT_STROKE,
        strokeWidth: 1,
        frameId,
        customData,
        now,
      }),
    );

    elements.push(
      textElement(
        {
          id: `${base}-tab-label`,
          x: originX + fragment.x + 7,
          y:
            originY +
            fragment.y +
            (tabHeight - FRAGMENT_FONT_SIZE * LINE_HEIGHT) / 2,
          width: Math.max(1, tabWidth - 14),
          height: FRAGMENT_FONT_SIZE * LINE_HEIGHT,
          text: fragment.label,
          fontSize: FRAGMENT_FONT_SIZE,
          align: "left",
          containerId: `${base}-tab`,
          strokeColor: FRAGMENT_STROKE,
        },
        frameId,
        customData,
        now,
      ),
    );
    bind(`${base}-tab`, { id: `${base}-tab-label`, type: "text" });

    for (const [at, divider] of fragment.dividers.entries()) {
      const lineId = `${base}-d-${at}`;
      elements.push({
        ...element({
          id: lineId,
          type: "line",
          x: originX + fragment.x,
          y: originY + divider.y,
          width: fragment.width,
          height: 0,
          strokeColor: FRAGMENT_STROKE,
          strokeWidth: 1,
          strokeStyle: "dashed",
          frameId,
          customData,
          now,
        }),
        points: [
          [0, 0],
          [fragment.width, 0],
        ],
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
      });

      if (divider.label) {
        elements.push(
          textElement(
            {
              id: `${lineId}-label`,
              x: originX + fragment.x + 8,
              y: originY + divider.y + 4,
              width: Math.max(40, fragment.width - 16),
              height: EDGE_FONT_SIZE * LINE_HEIGHT,
              text: divider.label,
              fontSize: EDGE_FONT_SIZE,
              align: "left",
              containerId: null,
              strokeColor: FRAGMENT_STROKE,
            },
            frameId,
            customData,
            now,
          ),
        );
      }
    }
  }

  // Lifelines after the fragments, so a border cannot cut through a guide.
  for (const [index, lifeline] of layout.lifelines.entries()) {
    elements.push({
      ...element({
        id: `${prefix}-l-${index}`,
        type: "line",
        x: originX + lifeline.x,
        y: originY + lifeline.y,
        width: 0,
        height: lifeline.height,
        strokeColor: LIFELINE_STROKE,
        strokeWidth: 1,
        strokeStyle: "dashed",
        frameId,
        customData,
        now,
      }),
      points: [
        [0, 0],
        [0, lifeline.height],
      ],
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
    });
  }

  // Notes keep their own row, so they never sit on a message.
  for (const [index, note] of layout.notes.entries()) {
    const noteId = `${prefix}-note-${index}`;
    elements.push(
      element({
        id: noteId,
        type: "rectangle",
        x: originX + note.x,
        y: originY + note.y,
        width: note.width,
        height: note.height,
        strokeColor: NODE_STROKE,
        strokeWidth: NODE_STYLES.note.strokeWidth,
        strokeStyle: "dashed",
        backgroundColor: NODE_STYLES.note.fill,
        frameId,
        customData,
        now,
      }),
    );
    elements.push(
      textElement(
        {
          id: `${noteId}-label`,
          x: originX + note.x + 12,
          y: originY + note.y + 12,
          width: Math.max(1, note.width - 24),
          height: note.lines * EDGE_FONT_SIZE * LINE_HEIGHT,
          text: note.label,
          fontSize: EDGE_FONT_SIZE,
          align: "center",
          containerId: noteId,
          strokeColor: NODE_STROKE,
        },
        frameId,
        customData,
        now,
      ),
    );
    bind(noteId, { id: `${noteId}-label`, type: "text" });
  }

  // Activation bars: a period of work, filled so an arrow crossing one reads.
  for (const [index, bar] of layout.bars.entries()) {
    elements.push(
      element({
        id: `${prefix}-bar-${index}`,
        type: "rectangle",
        x: originX + bar.x,
        y: originY + bar.y,
        width: bar.width,
        height: bar.height,
        strokeColor: NODE_STROKE,
        strokeWidth: 1,
        backgroundColor: BAR_FILL,
        frameId,
        customData,
        now,
      }),
    );
  }

  // Messages last, on top of the lifelines and bars they run between. A message
  // to itself loops out and back rather than becoming a zero-length arrow.
  for (const [index, message] of layout.messages.entries()) {
    const arrowId = `${prefix}-m-${index}`;
    const self = message.x1 === message.x2;
    const dx = message.x2 - message.x1;
    const points: [number, number][] = self
      ? [
          [0, 0],
          [46, 0],
          [46, 22],
          [0, 22],
        ]
      : [
          [0, 0],
          [dx, 0],
        ];

    elements.push({
      ...element({
        id: arrowId,
        type: "arrow",
        x: originX + (self ? message.x1 : Math.min(message.x1, message.x2)),
        y: originY + message.y,
        width: self ? 46 : Math.abs(dx),
        height: self ? 22 : 0,
        strokeColor: EDGE_STROKE,
        strokeStyle: message.dashed ? "dashed" : "solid",
        frameId,
        customData,
        now,
      }),
      points,
      lastCommittedPoint: null,
      // No bindings: a message belongs to a row of time, not to the boxes at
      // either end, and binding it would let a drag bend the sequence.
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: "arrow",
      elbowed: false,
    });

    const label =
      message.number !== undefined
        ? `${message.number}.${message.label ? ` ${message.label}` : ""}`
        : message.label;
    if (!label) continue;

    const width = Math.max(40, Math.round(label.length * EDGE_FONT_SIZE * 0.55));
    elements.push(
      textElement(
        {
          id: `${arrowId}-label`,
          x:
            originX +
            (self
              ? message.x1 + 54
              : (message.x1 + message.x2) / 2 - width / 2),
          y: originY + message.y - EDGE_FONT_SIZE - 8,
          width,
          height: EDGE_FONT_SIZE * LINE_HEIGHT,
          text: label,
          fontSize: EDGE_FONT_SIZE,
          align: self ? "left" : "center",
          containerId: null,
          strokeColor: EDGE_STROKE,
        },
        frameId,
        customData,
        now,
      ),
    );
  }

  assignIndices(
    elements,
    part === "all" ? 1 : 0,
    frameIndexFor(requestId, options.regionId ?? workerId),
  );

  for (const drawn of elements) {
    const list = bound.get(drawn.id);
    if (list) drawn.boundElements = list;
  }

  return elements;
}
