/**
 * Builds a plot: render the curve to an SVG, register it as a file, and place
 * an image that points at it.
 *
 * The only action that produces a file, so its bookkeeping lives here.
 */
import { graphCustomData, renderGraph } from "@qqdraw/shared";
import { imageElement, svgFile } from "../build.ts";
import { graphSpecOf, type SketchAction } from "../sketch-parse.ts";
import { centreFor, centreOfRect, fitInside } from "./geometry.ts";
import { EDGE_PAD, PLOT_MIN_WIDTH, SIZE_FRACTION, clamp } from "./style.ts";
import type { SketchBuild } from "./types.ts";

export function addPlot(
  build: SketchBuild,
  action: Extract<SketchAction, { op: "plot" }>,
  prefix: string,
): void {
  const { built, files, viewport, frameId, customData, now } = build;

  const spec = graphSpecOf(action.expression, action.variables);
  const title = action.title ?? action.expression;
  const drawn = renderGraph(spec, { title });
  // Parse refused an expression with no curve anywhere; this is the view
  // coming back empty, which is nothing to place rather than an empty box.
  if (drawn === null) return;

  const centre = centreFor(action.at, viewport);
  // The box keeps the picture's own proportions. A stretched grid would make
  // every slope on it a lie, and a plot is read for its slopes.
  const aspect = drawn.height / drawn.width;
  const room = Math.max(
    PLOT_MIN_WIDTH,
    Math.min(
      viewport.width - EDGE_PAD * 2,
      (viewport.height - EDGE_PAD * 2) / aspect,
    ),
  );
  const width = Math.round(
    clamp(SIZE_FRACTION[action.size ?? "large"] * viewport.width, PLOT_MIN_WIDTH, room),
  );
  const height = Math.round(width * aspect);
  const rect = fitInside(
    { x: centre.x - width / 2, y: centre.y - height / 2, width, height },
    viewport,
  );

  const plotId = `${prefix}-p`;
  const fileId = `${prefix}-plot-svg`;
  files.push(svgFile(fileId, drawn.svg, now));

  built.push({
    at: centreOfRect(rect),
    elements: [
      imageElement({
        id: plotId,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        fileName: fileId,
        frameId,
        // A plot the agent was asked for carries the same spec a recognised
        // one does, because the editor finds a curve by that shape rather
        // than by how it got here: double-clicking either opens the same
        // sliders, and the parameters are the person's own letters.
        customData: graphCustomData(
          {
            qqdraw: {
              ...customData.qqdraw,
              recognition: {
                kind: "equation",
                role: "plot",
                latex: title,
                expression: action.expression,
                variables: action.variables,
                plot: true,
                confidence: 1,
              },
            },
          },
          spec,
        ),
        now,
      }),
    ],
  });
}
