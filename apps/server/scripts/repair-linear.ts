/**
 * Repairs linear elements stored against their bounding box.
 *
 *   bun run --cwd apps/server repair:linear            # report only
 *   bun run --cwd apps/server repair:linear --apply    # write the repair
 *   bun run --cwd apps/server repair:linear --apply --board <uuid>
 *
 * Excalidraw stores a line as an absolute origin plus offsets from it, and its
 * linear editor asserts that the first offset is `[0, 0]`: a line stored against
 * its bounding box logs "Linear element is not normalized" whenever it is
 * selected, and shifts the first time somebody drags it. Connectors and strokes
 * written before the builders rebased on the first point are stored that way.
 *
 * The repair moves the origin to the first point and the offsets with it, so the
 * stroke is the same stroke in the same place, and bumps each rewritten element
 * to a new version so clients accept it.
 *
 * Dry run by default, for the same reason as `repair:indices`: the write is a
 * scene change, and a room that is live would flush over it. Restart the API (or
 * let the room go idle) before applying.
 */
import {
  auditLinearGeometry,
  repairLinearGeometry,
} from "../src/agent/repair.ts";
import { loadScene, saveScene } from "../src/boards/service.ts";
import { db, sql } from "../src/db/index.ts";
import { boards } from "../src/db/schema.ts";

const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const boardFlag = argv.indexOf("--board");
const only = boardFlag === -1 ? null : argv[boardFlag + 1];

if (boardFlag !== -1 && !only) {
  console.error("--board needs a board id");
  process.exit(2);
}

const targets = only
  ? [{ id: only, title: "" }]
  : await db.select({ id: boards.id, title: boards.title }).from(boards);

console.log(`repair   ${apply ? "applying" : "dry run (pass --apply to write)"}`);
console.log(`boards   ${targets.length}`);
console.log("");

let boardsChanged = 0;
let elementsChanged = 0;
let boardsClean = 0;

for (const target of targets) {
  const scene = await loadScene(target.id);
  if (!scene) {
    console.log(`board ${target.id}  skipped: no such board`);
    continue;
  }

  const before = auditLinearGeometry(scene.elements);
  if (before.displaced === 0 && before.unreadable === 0) {
    boardsClean++;
    continue;
  }

  const repaired = repairLinearGeometry(scene.elements);
  const after = auditLinearGeometry(repaired.elements);
  const label = target.title ? `${target.id} "${target.title}"` : target.id;

  console.log(
    `board ${label}\n` +
      `  before  ${before.displaced} displaced · ${before.unreadable} unreadable\n` +
      `  after   ${after.displaced} displaced · ${after.unreadable} unreadable\n` +
      `  rewrite ${repaired.changed} elements`,
  );

  if (apply && repaired.changed > 0) {
    await saveScene(target.id, repaired.elements);
    boardsChanged++;
    elementsChanged += repaired.changed;
    console.log("  written");
  }
}

console.log("");
console.log(
  apply
    ? `wrote ${elementsChanged} elements across ${boardsChanged} boards (${boardsClean} already clean)`
    : `${boardsClean} boards already clean; nothing written`,
);

await sql.end();
