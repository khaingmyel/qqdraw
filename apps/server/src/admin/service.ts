import type {
  AdminBoardListItem,
  AdminPage,
  AdminStats,
  AdminUserListItem,
  BoardVisibility,
  PlatformAdmin,
} from "@qqdraw/shared";
import { and, asc, desc, eq, gt, ilike, or, sql } from "drizzle-orm";
import { isUuid, removeBlobIfUnreferenced } from "../boards/service.ts";
import { db } from "../db/index.ts";
import {
  boardFiles,
  boardInvites,
  boardMembers,
  boards,
  platformAdmins,
  sessions,
  users,
} from "../db/schema.ts";
import { hashPassword, normalizeUsername, toPlatformAdmin } from "./auth.ts";

/**
 * Everything the platform dashboard reads and the few things it writes.
 *
 * Kept apart from `boards/service.ts` on purpose: this is an operator's view of
 * every account and board, not an owner's view of one. Nothing here is reachable
 * without an administrator session (the routes enforce that).
 *
 * Both lists are paginated in SQL rather than the browser. An operator surface
 * is exactly where "load everything and filter client-side" stops working, so
 * the database does the filter, the count and the slice.
 */

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

export type AdminListOptions = {
  query?: string;
  page?: number;
  pageSize?: number;
};

function resolvePagination(
  page: number | undefined,
  pageSize: number | undefined,
): { page: number; pageSize: number; offset: number } {
  const size =
    pageSize !== undefined && Number.isInteger(pageSize) && pageSize > 0
      ? Math.min(pageSize, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;
  const current =
    page !== undefined && Number.isInteger(page) && page > 0 ? page : 1;

  return { page: current, pageSize: size, offset: (current - 1) * size };
}

const countRow = () => ({ n: sql<number>`count(*)::int` });

export async function adminStats(): Promise<AdminStats> {
  const [
    [userRow],
    [boardRow],
    [publicRow],
    [privateRow],
    [memberRow],
    [inviteRow],
    [fileRow],
    [sessionRow],
    [adminRow],
  ] = await Promise.all([
    db.select(countRow()).from(users),
    db.select(countRow()).from(boards),
    db.select(countRow()).from(boards).where(eq(boards.visibility, "public")),
    db.select(countRow()).from(boards).where(eq(boards.visibility, "private")),
    db.select(countRow()).from(boardMembers),
    db
      .select(countRow())
      .from(boardInvites)
      .where(gt(boardInvites.expiresAt, new Date())),
    db.select(countRow()).from(boardFiles),
    db
      .select(countRow())
      .from(sessions)
      .where(gt(sessions.expiresAt, new Date())),
    db.select(countRow()).from(platformAdmins),
  ]);

  return {
    users: Number(userRow?.n ?? 0),
    boards: Number(boardRow?.n ?? 0),
    publicBoards: Number(publicRow?.n ?? 0),
    privateBoards: Number(privateRow?.n ?? 0),
    boardMembers: Number(memberRow?.n ?? 0),
    boardInvites: Number(inviteRow?.n ?? 0),
    boardFiles: Number(fileRow?.n ?? 0),
    sessions: Number(sessionRow?.n ?? 0),
    admins: Number(adminRow?.n ?? 0),
  };
}

/**
 * Accounts, newest first, with the number of boards each owns. The join is a
 * `leftJoin` so an account with no boards is still listed (with a zero), which
 * is exactly the account an operator is usually looking for.
 */
export async function listAdminUsers(
  options: AdminListOptions = {},
): Promise<AdminPage<AdminUserListItem>> {
  const query = options.query?.trim() ?? "";
  const pattern = query === "" ? null : `%${query}%`;
  const where = pattern
    ? or(ilike(users.email, pattern), ilike(users.name, pattern))
    : undefined;
  const { page, pageSize, offset } = resolvePagination(
    options.page,
    options.pageSize,
  );

  const [rows, [count]] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        avatarUrl: users.avatarUrl,
        plan: users.plan,
        createdAt: users.createdAt,
        lastSeenAt: users.lastSeenAt,
        googleLinked: sql<boolean>`${users.googleSub} is not null`,
        boardCount: sql<number>`count(${boards.id})::int`,
      })
      .from(users)
      .leftJoin(boards, eq(boards.ownerId, users.id))
      .where(where)
      .groupBy(users.id)
      // A stable tie-breaker keeps an offset page from reordering rows that share
      // a timestamp between two requests.
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(pageSize)
      .offset(offset),
    db.select(countRow()).from(users).where(where),
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      avatarUrl: row.avatarUrl,
      plan: row.plan,
      createdAt: row.createdAt.toISOString(),
      lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
      googleLinked: Boolean(row.googleLinked),
      boardCount: Number(row.boardCount),
    })),
    total: Number(count?.n ?? 0),
    page,
    pageSize,
  };
}

/**
 * Boards across every account, most recently updated first. The owner is joined
 * in so a row is actionable without a second lookup; a pre-accounts board has
 * no owner and is shown as unowned.
 */
export async function listAdminBoards(
  options: AdminListOptions & { visibility?: BoardVisibility } = {},
): Promise<AdminPage<AdminBoardListItem>> {
  const query = options.query?.trim() ?? "";
  const pattern = query === "" ? null : `%${query}%`;
  const where = and(
    pattern
      ? or(
          ilike(boards.title, pattern),
          ilike(users.name, pattern),
          ilike(users.email, pattern),
        )
      : undefined,
    options.visibility ? eq(boards.visibility, options.visibility) : undefined,
  );
  const { page, pageSize, offset } = resolvePagination(
    options.page,
    options.pageSize,
  );

  const [rows, [count]] = await Promise.all([
    db
      .select({
        id: boards.id,
        title: boards.title,
        visibility: boards.visibility,
        ownerId: boards.ownerId,
        createdAt: boards.createdAt,
        updatedAt: boards.updatedAt,
        elementCount: sql<number>`coalesce(jsonb_array_length(${boards.elements}), 0)::int`,
        ownerName: users.name,
        ownerEmail: users.email,
      })
      .from(boards)
      .leftJoin(users, eq(users.id, boards.ownerId))
      .where(where)
      .orderBy(desc(boards.updatedAt), desc(boards.id))
      .limit(pageSize)
      .offset(offset),
    db
      .select(countRow())
      .from(boards)
      .leftJoin(users, eq(users.id, boards.ownerId))
      .where(where),
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      visibility: row.visibility,
      ownerId: row.ownerId,
      ownerName: row.ownerName,
      ownerEmail: row.ownerEmail,
      elementCount: Number(row.elementCount),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
    total: Number(count?.n ?? 0),
    page,
    pageSize,
  };
}

/**
 * The boards an account owns, so the route can drop their live rooms before the
 * account (and the boards, by cascade) disappear. Without this, a connected
 * client would keep flushing into a room whose rows no longer exist.
 */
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

export async function listPlatformAdmins(): Promise<PlatformAdmin[]> {
  const rows = await db
    .select({
      id: platformAdmins.id,
      username: platformAdmins.username,
      createdAt: platformAdmins.createdAt,
      lastLoginAt: platformAdmins.lastLoginAt,
    })
    .from(platformAdmins)
    .orderBy(asc(platformAdmins.username));

  return rows.map(toPlatformAdmin);
}

export async function countPlatformAdmins(): Promise<number> {
  const [row] = await db.select(countRow()).from(platformAdmins);
  return Number(row?.n ?? 0);
}

/**
 * `null` means the username is taken. The route validates the shape first; this
 * only enforces uniqueness, with the database as the last word.
 */
export async function createPlatformAdmin(
  username: string,
  password: string,
): Promise<PlatformAdmin | null> {
  const passwordHash = await hashPassword(password);
  const [row] = await db
    .insert(platformAdmins)
    .values({ username: normalizeUsername(username), passwordHash })
    .onConflictDoNothing({ target: platformAdmins.username })
    .returning();

  return row ? toPlatformAdmin(row) : null;
}

export type RemoveAdminResult = "deleted" | "missing" | "last-admin";

/**
 * Removes an administrator, refusing to remove the last one.
 *
 * One statement, because the check and the delete used to be two: two concurrent
 * removals could each see two admins, each delete one, and leave the platform
 * with nobody who can open the dashboard. `and (select count(*)) > 1` in the
 * same statement as the delete makes that impossible — the second one simply
 * matches no row.
 */
export async function deletePlatformAdmin(
  id: string,
): Promise<RemoveAdminResult> {
  if (!isUuid(id)) return "missing";

  const deleted = (await db.execute(sql`
    delete from platform_admins
     where id = ${id}
       and (select count(*) from platform_admins) > 1
    returning id
  `)) as unknown as { id: string }[];

  if (deleted.length > 0) return "deleted";

  // Nothing was deleted: either it is the last administrator or there is no
  // such row. Saying which is worth a round trip on a path an operator is
  // already watching closely.
  const [row] = await db
    .select({ id: platformAdmins.id })
    .from(platformAdmins)
    .where(eq(platformAdmins.id, id));

  return row ? "last-admin" : "missing";
}
