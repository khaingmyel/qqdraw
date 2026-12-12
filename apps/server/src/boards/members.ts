import type { BoardBan, BoardMember, BoardMeta } from "@qqdraw/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { boardBans, boardMembers, boards, users } from "../db/schema.ts";
import { isUuid, toMeta } from "./shared.ts";

export async function isBoardMember(
  boardId: string,
  userId: string,
): Promise<boolean> {
  if (!isUuid(boardId) || !isUuid(userId)) return false;

  const [row] = await db
    .select({ userId: boardMembers.userId })
    .from(boardMembers)
    .where(
      and(
        eq(boardMembers.boardId, boardId),
        eq(boardMembers.userId, userId),
      ),
    );

  return row !== undefined;
}

/**
 * The access rule, in one place.
 *
 * `public` is the original product: the link is the invitation and a guest with
 * no account may open and draw on it. `private` narrows that to the owner plus
 * anyone with a row in `board_members`.
 *
 * A viewer who may not see a private board gets `null` — the same answer as a
 * board that does not exist. Distinguishing the two would turn this endpoint
 * into an oracle for "is there a private board with this id", which the ids are
 * deliberately unguessable to prevent anyway.
 */
export async function boardForViewer(
  id: string,
  userId: string | null,
): Promise<BoardMeta | null> {
  if (!isUuid(id)) return null;

  const [row] = await db.select().from(boards).where(eq(boards.id, id));
  if (!row) return null;

  // A ban outranks visibility: it is the only way to keep someone out of a
  // public board, and it answers the same "not found" so it does not announce
  // itself to the person it applies to.
  if (userId !== null && (await isBoardBanned(id, userId))) return null;

  if (row.visibility === "public") return toMeta(row);

  if (userId === null) return null;
  if (row.ownerId === userId) return toMeta(row);
  if (await isBoardMember(id, userId)) return toMeta(row);

  return null;
}

export async function isBoardBanned(
  boardId: string,
  userId: string,
): Promise<boolean> {
  if (!isUuid(boardId) || !isUuid(userId)) return false;

  const [row] = await db
    .select({ userId: boardBans.userId })
    .from(boardBans)
    .where(
      and(eq(boardBans.boardId, boardId), eq(boardBans.userId, userId)),
    );

  return row !== undefined;
}

/**
 * Everyone allowed to stay in a private board's live room: the owner and the
 * invited members. Used to evict guests the moment a board turns private.
 */
export async function boardAudience(id: string): Promise<Set<string>> {
  const audience = new Set<string>();
  if (!isUuid(id)) return audience;

  const [board] = await db
    .select({ ownerId: boards.ownerId })
    .from(boards)
    .where(eq(boards.id, id));

  if (board?.ownerId) audience.add(board.ownerId);

  const members = await db
    .select({ userId: boardMembers.userId })
    .from(boardMembers)
    .where(eq(boardMembers.boardId, id));

  for (const member of members) audience.add(member.userId);

  return audience;
}

/**
 * Invited members, newest last, with the account details the header shows.
 *
 * The owner is not in this list: they are on the board by right, not by row, so
 * mixing the two would mean deleting the owner to remove a member.
 */
export async function listBoardMembers(
  boardId: string,
): Promise<BoardMember[]> {
  if (!isUuid(boardId)) return [];

  const [board] = await db
    .select({ ownerId: boards.ownerId, createdAt: boards.createdAt })
    .from(boards)
    .where(eq(boards.id, boardId));

  if (!board) return [];

  const result: BoardMember[] = [];

  // The owner is rendered in the same list so the panel is the whole answer to
  // "who is on this board" — but with `role: "owner"`, so no control offers to
  // remove them.
  if (board.ownerId) {
    const [owner] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(eq(users.id, board.ownerId));

    if (owner) {
      result.push({
        userId: owner.id,
        name: owner.name,
        email: owner.email,
        avatarUrl: owner.avatarUrl,
        role: "owner",
        addedAt: board.createdAt.toISOString(),
      });
    }
  }

  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      avatarUrl: users.avatarUrl,
      addedAt: boardMembers.createdAt,
    })
    .from(boardMembers)
    .innerJoin(users, eq(users.id, boardMembers.userId))
    .where(eq(boardMembers.boardId, boardId))
    .orderBy(asc(boardMembers.createdAt));

  for (const row of rows) {
    result.push({
      userId: row.userId,
      name: row.name,
      email: row.email,
      avatarUrl: row.avatarUrl,
      role: "member",
      addedAt: row.addedAt.toISOString(),
    });
  }

  return result;
}

/** One account, found by the email people know each other by. */
export async function userByEmail(
  email: string,
): Promise<{ id: string; name: string; email: string; avatarUrl: string | null } | null> {
  const normalized = email.trim().toLowerCase();
  if (normalized.length === 0) return null;

  const [row] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(eq(users.email, normalized));

  return row ?? null;
}

/** One account, found by id. Used to validate a ban target. */
export async function userById(
  userId: string,
): Promise<{ id: string } | null> {
  if (!isUuid(userId)) return null;

  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId));

  return row ?? null;
}

/** Idempotent: inviting someone twice is not an error. */
export async function addBoardMember(
  boardId: string,
  userId: string,
): Promise<void> {
  await db
    .insert(boardMembers)
    .values({ boardId, userId })
    .onConflictDoNothing();
}

export async function removeBoardMember(
  boardId: string,
  userId: string,
): Promise<boolean> {
  if (!isUuid(boardId) || !isUuid(userId)) return false;

  const rows = await db
    .delete(boardMembers)
    .where(
      and(
        eq(boardMembers.boardId, boardId),
        eq(boardMembers.userId, userId),
      ),
    )
    .returning({ userId: boardMembers.userId });

  return rows.length > 0;
}

/**
 * Blocks an account from a board and drops any membership it still holds.
 *
 * Ban and membership are kept separate so re-inviting after a ban is a
 * deliberate second act: the ban has to be lifted first.
 */
export async function banBoardMember(
  boardId: string,
  userId: string,
): Promise<void> {
  await db
    .insert(boardBans)
    .values({ boardId, userId })
    .onConflictDoNothing();

  await removeBoardMember(boardId, userId);
}

// --- Bans -------------------------------------------------------------

export async function listBoardBans(boardId: string): Promise<BoardBan[]> {
  if (!isUuid(boardId)) return [];

  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      avatarUrl: users.avatarUrl,
      bannedAt: boardBans.createdAt,
    })
    .from(boardBans)
    .innerJoin(users, eq(users.id, boardBans.userId))
    .where(eq(boardBans.boardId, boardId))
    .orderBy(desc(boardBans.createdAt));

  return rows.map((row) => ({
    userId: row.userId,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatarUrl,
    bannedAt: row.bannedAt.toISOString(),
  }));
}

export async function unbanBoardMember(
  boardId: string,
  userId: string,
): Promise<boolean> {
  if (!isUuid(boardId) || !isUuid(userId)) return false;

  const rows = await db
    .delete(boardBans)
    .where(and(eq(boardBans.boardId, boardId), eq(boardBans.userId, userId)))
    .returning({ userId: boardBans.userId });

  return rows.length > 0;
}
