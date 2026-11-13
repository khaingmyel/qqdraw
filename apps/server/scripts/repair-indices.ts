/**
 * Repairs element order on boards drawn before the builder assigned indices.
 *
 *   bun run --cwd apps/server repair:indices            # report only
 *   bun run --cwd apps/server repair:indices --apply    # write the repair
 *   bun run --cwd apps/server repair:indices --apply --board <uuid>
 *
 * Dry run by default, because the write is a scene change: a client holding the
 * room in memory would have to accept the new versions, and the wrong moment is
 * a board somebody is looking at. Restart the API (or let the room go idle)
 * first: rooms are rebuilt from Postgres on the next join, so a repair applied
 * while a room is live can be overwritten by its next flush.
 */
import { auditSceneIndices, repairAgentIndices } from "../src/agent/repair.ts";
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

  const before = auditSceneIndices(scene.elements);
  if (before.brokenBindings === 0 && before.outOfOrder === 0) {
    boardsClean++;
    continue;
  }

  const repaired = repairAgentIndices(scene.elements);
  const after = auditSceneIndices(repaired.elements);
  const label = target.title ? `${target.id} "${target.title}"` : target.id;

  console.log(
    `board ${label}\n` +
      `  before  ${before.brokenBindings} misplaced labels · ${before.outOfOrder} out of order\n` +
      `  after   ${after.brokenBindings} misplaced labels · ${after.outOfOrder} out of order\n` +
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
