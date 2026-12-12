import type { SceneElement } from "@qqdraw/shared";
import type { LaidOutPlan } from "../layout.ts";
import { buildEdges } from "./edges.ts";
import type { Bound } from "./elements.ts";
import { buildFrame } from "./frames.ts";
import { buildGroups } from "./groups.ts";
import { buildHeader } from "./header.ts";
import { assignIndices, frameIdFor, frameIndexFor } from "./indices.ts";
import { buildNodes } from "./nodes.ts";
import type { BuildOptions } from "./types.ts";

export function buildDiagram(
  layout: LaidOutPlan,
  options: BuildOptions,
): SceneElement[] {
  const part = options.part ?? "all";
  if (part === "frame") return [buildFrame(layout, options)];

  const now = options.now ?? Date.now();
  const { requestId, workerId, by } = options;
  const frameId = frameIdFor(requestId, options.regionId ?? workerId);

  // Under `qqdraw` so it shares a namespace with a person's `label` without
  // either key disturbing the other.
  const customData = { qqdraw: { agent: { requestId, workerId, by } } };

  const elements: SceneElement[] = part === "all" ? [buildFrame(layout, options)] : [];
  const shapes = new Map<string, SceneElement>();
  const bound = new Map<string, Bound[]>();
  const bind = (targetId: string, entry: Bound): void => {
    const list = bound.get(targetId) ?? [];
    list.push(entry);
    bound.set(targetId, list);
  };

  // The heading comes first, so a worker's reveal reads as a titled card being
  // filled rather than as boxes landing in an empty frame.
  buildHeader(elements, layout, options, frameId, customData, now);

  buildGroups(elements, layout, options, frameId, customData, now);
  buildNodes(elements, layout, options, frameId, customData, now, shapes, bind);
  buildEdges(elements, layout, options, frameId, customData, now, shapes, bind);

  // Numbering comes last, in emission order, because it depends on how many
  // elements the layout produced. The frame keeps the key it was built with, so
  // `part: "frame"` and `part: "all"` agree.
  assignIndices(
    elements,
    part === "all" ? 1 : 0,
    frameIndexFor(requestId, options.regionId ?? workerId),
  );

  // Bindings are known only once every element exists, so apply them last.
  // Order is unchanged: this only fills a field.
  for (const drawn of elements) {
    const list = bound.get(drawn.id);
    if (list) drawn.boundElements = list;
  }

  return elements;
}
