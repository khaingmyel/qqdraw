import { renderGraph, type GraphSpec, type PlotView } from "@qqdraw/shared";

/**
 * Drawing a graph in this tab.
 *
 * The server drew the first curve when the equation was recognised; this is the
 * same `renderGraph` the server used, so a slider move cannot make the curve
 * disagree with the one everyone else was shown.
 */

/** The range a slider starts in. Wide enough for a teaching example, fine enough to feel smooth. */
export const GRAPH_SLIDER = { min: -10, max: 10, step: 0.1 } as const;

export type GraphPreview = {
  dataUrl: string;
  width: number;
  height: number;
  /**
   * The window the picture was drawn in, after fitting.
   *
   * The editor maps a pointer to a scene point against it: the spec only says
   * which x range was asked for, and the y range is the fitter's answer.
   */
  view: PlotView;
};

/** A picture of the curve at these values, or null when there is no curve. */
export function graphPreview(
  spec: GraphSpec,
  title?: string,
): GraphPreview | null {
  const drawn = renderGraph(spec, { title });
  if (drawn === null) return null;

  return {
    dataUrl: svgDataUrl(drawn.svg),
    width: drawn.width,
    height: drawn.height,
    view: drawn.view,
  };
}

/**
 * A base64 data URL from an SVG string.
 *
 * `btoa` only takes Latin-1, so the UTF-8 bytes are walked into a binary string
 * first; a plot title can contain anything the equation did.
 */
export function svgDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}
