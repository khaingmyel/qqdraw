import {
  GRAPH_VIEW,
  defaultGraphValues,
  renderGraph,
  type EquationArtifact,
  type GraphSpec,
  type SceneBox,
  type SceneElement,
  type SceneFile,
} from "@qqdraw/shared";
import { imageElement } from "./build.ts";
import { EquationError } from "./equation.ts";
import { renderTex } from "./math.ts";

/**
 * What a recognised equation becomes on the board.
 *
 * The equation and its plot are both images: an SVG file plus an image element,
 * the same pair `buildMath` uses for a calculated line. Keeping the pixels in
 * files means the client can paint them without re-running TeX or the plotter,
 * and the ids are derived from the request so a rebuild finds the same names.
 *
 * The spec the preview and Phase 4 need (expression, the parameter values, the
 * view) rides on `customData.qqdraw.recognition`, tagged with `role` so the
 * caller can tell the line from the curve.
 */

/** Space between the set equation and the plot beneath it. */
const PLOT_GAP = 24;

type Role = "equation" | "plot";

type Recognition = {
  kind: "equation";
  role: Role;
  latex: string;
  expression: string | null;
  variables: string[];
  plot: boolean;
  confidence: number;
  /** The parameter values the curve was drawn with; plot role only. */
  values?: Record<string, number>;
  /** The x window the curve was drawn over; plot role only. */
  view?: { xMin: number; xMax: number };
};

function recognitionOf(
  artifact: EquationArtifact,
  role: Role,
  plot: boolean,
  spec?: GraphSpec,
): Recognition {
  const recognition: Recognition = {
    kind: "equation",
    role,
    latex: artifact.latex,
    expression: artifact.expression,
    variables: artifact.variables,
    plot,
    confidence: artifact.confidence,
  };

  if (spec !== undefined) {
    recognition.values = spec.values;
    recognition.view = { xMin: spec.xMin, xMax: spec.xMax };
  }

  return recognition;
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

function svgFile(id: string, svg: string, now: number): SceneFile {
  return {
    id,
    mimeType: "image/svg+xml",
    dataURL: svgDataUrl(svg),
    created: now,
    version: 1,
  };
}

export function buildEquation(args: {
  artifact: EquationArtifact;
  box: SceneBox;
  requestId: string;
  now?: number;
}): { elements: SceneElement[]; files: SceneFile[]; plotted: boolean } {
  const { artifact, box, requestId } = args;
  const now = args.now ?? Date.now();

  const rendered = renderTex(artifact.latex);
  if (rendered === null) {
    throw new EquationError(
      "invalid-expression",
      `The equation could not be set: ${artifact.latex}`,
    );
  }

  // Work out the plot before building the equation element, because whether a
  // curve lands decides the `plot` flag the equation element reports.
  let plot: { svg: string; width: number; height: number } | null = null;
  let spec: GraphSpec | null = null;

  if (artifact.expression !== null && artifact.plot) {
    // Parameters start at a visible value; the editor moves them later. This is
    // why a parameterised line now plots immediately instead of waiting.
    spec = {
      expression: artifact.expression,
      variables: artifact.variables,
      values: defaultGraphValues(artifact.variables),
      xMin: GRAPH_VIEW.xMin,
      xMax: GRAPH_VIEW.xMax,
    };

    const drawn = renderGraph(spec, { title: artifact.latex });
    // Null means every sample was outside the reals, or the expression is not
    // a function of x: the equation still sets, but there is no curve.
    if (drawn !== null) {
      plot = { svg: drawn.svg, width: drawn.width, height: drawn.height };
    }
  }

  const elements: SceneElement[] = [];
  const files: SceneFile[] = [];

  const equationFileId = `${requestId}-equation-svg`;
  elements.push(
    imageElement({
      id: `${requestId}-equation`,
      x: box.x,
      y: box.y,
      width: rendered.width,
      height: rendered.height,
      fileName: equationFileId,
      frameId: null,
      customData: {
        qqdraw: {
          recognition: recognitionOf(artifact, "equation", plot !== null),
        },
      },
      now,
    }),
  );
  files.push(svgFile(equationFileId, rendered.svg, now));

  if (plot !== null && spec !== null) {
    const plotFileId = `${requestId}-plot-svg`;
    elements.push(
      imageElement({
        id: `${requestId}-plot`,
        x: box.x,
        y: box.y + rendered.height + PLOT_GAP,
        width: plot.width,
        height: plot.height,
        fileName: plotFileId,
        frameId: null,
        customData: {
          qqdraw: {
            recognition: recognitionOf(artifact, "plot", true, spec),
          },
        },
        now,
      }),
    );
    files.push(svgFile(plotFileId, plot.svg, now));
  }

  return { elements, files, plotted: plot !== null };
}
