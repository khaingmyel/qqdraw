import type { ArtifactLayout } from "../build.ts";
import { layoutPlan, packArtifacts, type PackedArtifacts } from "../layout.ts";
import { layoutMath } from "../math.ts";
import type { RegionPlan } from "../partition.ts";
import { layoutSequence } from "../sequence.ts";

/** The turn's regions, laid out and then packed into one area. */
export type LaidOutTurn = {
  artifacts: ArtifactLayout[];
  packed: PackedArtifacts<ArtifactLayout["layout"]>;
};

/** Lays out one artifact per region and packs them beside each other. */
export function layoutTurn(
  regions: readonly RegionPlan[],
  packWidth: number,
): LaidOutTurn {
  // One layout per region, carrying its kind. A calculation is packed by
  // size beside a flowchart and drawn by its own builder: packing only ever
  // asks a layout how big it is.
  const artifacts: ArtifactLayout[] = regions.map((region): ArtifactLayout => {
    if (region.kind === "sequence") {
      return { kind: "sequence", layout: layoutSequence(region.plan) };
    }
    if (region.kind === "math") {
      return { kind: "math", layout: layoutMath(region.plan) };
    }
    return { kind: "diagram", layout: layoutPlan(region.plan) };
  });
  const packed = packArtifacts(
    artifacts.map((artifact) => artifact.layout),
    { maxWidth: packWidth },
  );

  return { artifacts, packed };
}
