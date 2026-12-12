/**
 * Turns a laid-out plan into scene elements.
 *
 * Pure and deterministic: same plan, same options, same elements — which is
 * what makes an agent turn replayable, diffable and revertible. Ids derive from
 * the request and worker rather than from randomness, so "which elements did
 * this worker draw" is answerable by looking at an id.
 *
 * The bindings are the part that matters. An arrow that is merely near two boxes
 * looks like a diagram; an arrow bound to them *is* one — drag a node and the
 * edge follows, because the drawer re-routes it. That is exactly the detail a
 * model gets wrong and code gets right.
 *
 * Indices are explicit rather than null. A null index lets the browser assign
 * one from the array order it happens to have, and its sort comparator keeps
 * array order only when *both* elements have an index — so a batch of unreviewed
 * elements lands in an order nobody chose, and a label can end up before the box
 * it labels. Excalidraw treats that as a broken scene. Here the builder says the
 * order once, so every client agrees.
 *
 * The implementation lives under `./build/`, split by responsibility: shared
 * style and geometry first, then one module per kind of artifact.
 */

export { FRAME_STROKE, NODE_STROKE } from "./build/style.ts";
export type { BuildOptions } from "./build/types.ts";
export { frameIdFor, frameIndexFor } from "./build/indices.ts";
export {
  element,
  elementExtent,
  elementsExtent,
  textElement,
} from "./build/elements.ts";
export type {
  ElementBase,
  ElementExtent,
  TextInput,
} from "./build/elements.ts";
export { buildFrame } from "./build/frames.ts";
export { buildDiagram } from "./build/diagram.ts";
export { buildSequence } from "./build/sequence.ts";
export { buildMath, svgFile, mathFiles, imageElement } from "./build/math.ts";
export {
  artifactFiles,
  buildArtifact,
  artifactStops,
} from "./build/artifact.ts";
export type { ArtifactLayout, ArtifactStop } from "./build/artifact.ts";
