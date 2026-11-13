/**
 * Removes tombstoned elements from stored scenes.
 *
 *   bun run --cwd apps/server repair:tombstones            # report only
 *   bun run --cwd apps/server repair:tombstones --apply    # write the prune
 *   bun run --cwd apps/server repair:tombstones --apply --board <uuid>
 *
 * A tombstone exists so a deletion can win against a client that is still
 * holding the element. Once every client has seen the deletion it is dead
 * weight — and on a board that has been revised many times it is most of the
 * row, which also makes every load and flush carry elements nobody can see.
 *
 * Dry run by default, and stop the API first (or let the room go idle): a live
 * room keeps its own copy in memory, and its next flush would write the
 * tombstones straight back.
 */
import { loadScene, saveScene } from "../src/boards/service.ts";
import { db } from "../src/db/index.ts";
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

console.log(`prune    ${apply ? "applying" : "dry run (pass --apply to write)"}`);
console.log(`boards   ${targets.length}`);
console.log("");

let changedBoards = 0;
let removed = 0;

for (const target of targets) {
  const scene = await loadScene(target.id);
  if (!scene) {
    console.log(`board ${target.id}  skipped: no such board`);
    continue;
  }

  const live = scene.elements.filter((element) => element.isDeleted !== true);
  const dead = scene.elements.length - live.length;

  if (dead === 0) {
    console.log(`board ${target.id}  clean (${live.length} elements)`);
    continue;
  }

  const label = target.title ? `${target.id} "${target.title}"` : target.id;
  console.log(`board ${label}\n  removing ${dead} tombstones, keeping ${live.length}`);

  if (apply) {
    await saveScene(target.id, live);
    changedBoards++;
    removed += dead;
  }
}

console.log("");
console.log(
  apply
    ? `pruned   ${removed} tombstones from ${changedBoards} board${changedBoards === 1 ? "" : "s"}`
    : "dry run  nothing written; pass --apply",
);

process.exit(0);
