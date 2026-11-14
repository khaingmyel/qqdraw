import { eq } from "drizzle-orm";
import {
  isUuid,
  loadAnnotations,
  loadScene,
  removeBlobIfUnreferenced,
} from "../boards/service.ts";
import { db } from "../db/index.ts";
import { boardFiles, boardMembers, boards, users } from "../db/schema.ts";

/**
 * The account's own view of itself.
 *
 * Kept apart from `admin/service.ts`, which is an operator's view of everyone:
 * these functions answer only for the account that asked, and the routes that
 * call them never accept an id from the request.
 */

/** The boards an account owns, so a caller can drop their live rooms first. */
export async function boardIdsOwnedBy(ownerId: string): Promise<string[]> {
  if (!isUuid(ownerId)) return [];

  const rows = await db
    .select({ id: boards.id })
    .from(boards)
    .where(eq(boards.ownerId, ownerId));

  return rows.map((row) => row.id);
}

/**
 * Deletes an account and everything that hangs off it.
 *
 * The schema does the cascade for the rows: boards, memberships, bans,
 * invitations, sessions and the `board_files` metadata all reference the row
 * with `on delete cascade` (or `set null` for the invite's actor). The bytes are
 * not a row, though, so they need the same treatment `deleteBoard` gives them —
 * "delete an account and everything it owns" has to mean the images too, or a
 * removed person's pictures stay on the volume for ever with nothing pointing at
 * them.
 */
export async function deleteAccount(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;

  // Read the blobs this account's boards named before the cascade takes the rows
  // that name them: afterwards there is no way to tell which were theirs, and a
  // blob is shared by content, so only the unreferenced ones may go.
  const shas = await db
    .selectDistinct({ sha256: boardFiles.sha256 })
    .from(boardFiles)
    .innerJoin(boards, eq(boards.id, boardFiles.boardId))
    .where(eq(boards.ownerId, id));

  const rows = await db
    .delete(users)
    .where(eq(users.id, id))
    .returning({ id: users.id });

  if (rows.length === 0) return false;

  for (const row of shas) {
    if (row.sha256) await removeBlobIfUnreferenced(row.sha256);
  }

  return true;
}

/**
 * Everything the account owns, in one JSON document.
 *
 * Deliberately the whole scene rather than a list of ids: an export is only a
 * copy of your work if it opens without this service. Images travel as data
 * URLs, which is what the canvas consumes and what `loadScene` already builds.
 *
 * Boards this account is a member of are named but not copied: their contents
 * belong to the owner, and the member can still export them from the board.
 */
export async function exportAccount(
  userId: string,
): Promise<AccountExport | null> {
  if (!isUuid(userId)) return null;

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      avatarUrl: users.avatarUrl,
      plan: users.plan,
      createdAt: users.createdAt,
      lastSeenAt: users.lastSeenAt,
    })
    .from(users)
    .where(eq(users.id, userId));

  if (!user) return null;

  const owned = await db
    .select({
      id: boards.id,
      title: boards.title,
      visibility: boards.visibility,
      createdAt: boards.createdAt,
      updatedAt: boards.updatedAt,
    })
    .from(boards)
    .where(eq(boards.ownerId, userId))
    .orderBy(boards.createdAt);

  const exportedBoards: AccountExport["boards"] = [];
  for (const board of owned) {
    const [scene, annotations] = await Promise.all([
      loadScene(board.id),
      loadAnnotations(board.id),
    ]);

    exportedBoards.push({
      id: board.id,
      title: board.title,
      visibility: board.visibility,
      createdAt: board.createdAt.toISOString(),
      updatedAt: board.updatedAt.toISOString(),
      elements: scene?.elements ?? [],
      files: (scene?.files ?? []).map((file) => ({
        id: file.id,
        mimeType: file.mimeType,
        created: file.created,
        version: file.version,
        dataURL: file.dataURL,
      })),
      // `chatHasOlder` is pagination state, not the account's data.
      comments: annotations.comments,
      chat: annotations.chat,
    });
  }

  const memberships = await db
    .select({
      boardId: boards.id,
      title: boards.title,
      since: boardMembers.createdAt,
    })
    .from(boardMembers)
    .innerJoin(boards, eq(boards.id, boardMembers.boardId))
    .where(eq(boardMembers.userId, userId))
    .orderBy(boardMembers.createdAt);

  return {
    exportedAt: new Date().toISOString(),
    account: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      plan: user.plan,
      createdAt: user.createdAt.toISOString(),
      lastSeenAt: user.lastSeenAt?.toISOString() ?? null,
    },
    boards: exportedBoards,
    memberships: memberships.map((row) => ({
      boardId: row.boardId,
      title: row.title,
      since: row.since.toISOString(),
    })),
  };
}

export type AccountExport = {
  exportedAt: string;
  account: {
    id: string;
    email: string;
    name: string;
    avatarUrl: string | null;
    plan: string;
    createdAt: string;
    lastSeenAt: string | null;
  };
  boards: {
    id: string;
    title: string;
    visibility: string;
    createdAt: string;
    updatedAt: string;
    elements: unknown[];
    files: {
      id: string;
      mimeType: string;
      created: number;
      version?: number;
      dataURL: string;
    }[];
    comments: unknown[];
    chat: unknown[];
  }[];
  memberships: { boardId: string; title: string; since: string }[];
};
