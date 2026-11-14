import type {
  BoardBan,
  BoardComment,
  BoardListItem,
  BoardMember,
  BoardMeta,
  BoardVisibility,
  ChatCursor,
  ChatMessage,
  PendingInvite,
  SceneElement,
  SceneFile,
} from "@qqdraw/shared";
import {
  MAX_BOARD_TITLE_LENGTH,
  MAX_CHAT_HISTORY,
  MAX_COMMENTS_PER_BOARD,
} from "@qqdraw/shared";
import { and, asc, desc, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { hashToken } from "../auth/session.ts";
import { db } from "../db/index.ts";
import {
  boardBans,
  boardChatMessages,
  boardComments,
  boardFiles,
  boardInvites,
  boardMembers,
  boards,
  users,
  type BoardChatMessageRow,
  type BoardCommentRow,
  type BoardFileRow,
  type BoardRow,
} from "../db/schema.ts";
import { env } from "../env.ts";
import { decodeDataUrl, dataUrlByteLength, toDataUrl } from "../files/data-url.ts";
import { fileStore } from "../files/index.ts";
import { referencedFileIds } from "../files/references.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function toMeta(
  row: Pick<
    BoardRow,
    "id" | "title" | "visibility" | "ownerId" | "createdAt" | "updatedAt"
  >,
): BoardMeta {
  return {
    id: row.id,
    title: row.title,
    visibility: row.visibility,
    ownerId: row.ownerId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function normalizeTitle(title: string | undefined): string {
  const trimmed = (title ?? "").trim().slice(0, MAX_BOARD_TITLE_LENGTH);
  return trimmed.length > 0 ? trimmed : "Untitled board";
}

export async function listBoards(ownerId: string): Promise<BoardListItem[]> {
  const rows = await db
    .select({
      id: boards.id,
      title: boards.title,
      visibility: boards.visibility,
      ownerId: boards.ownerId,
      createdAt: boards.createdAt,
      updatedAt: boards.updatedAt,
      elementCount: sql<number>`coalesce(jsonb_array_length(${boards.elements}), 0)`,
    })
    .from(boards)
    .where(eq(boards.ownerId, ownerId))
    .orderBy(desc(boards.updatedAt));

  return rows.map((row) => ({
    ...toMeta(row),
    elementCount: Number(row.elementCount),
  }));
}

/**
 * How many boards an account owns. Used by the platform board limit; the count
 * is a cheap indexed aggregate, not a scene read.
 */
export async function countBoardsOwnedBy(ownerId: string): Promise<number> {
  if (!isUuid(ownerId)) return 0;

  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(boards)
    .where(eq(boards.ownerId, ownerId));

  return Number(row?.n ?? 0);
}

export async function createBoard(
  title: string | undefined,
  ownerId: string,
  visibility: BoardVisibility = "private",
): Promise<BoardMeta> {
  const [row] = await db
    .insert(boards)
    .values({ title: normalizeTitle(title), ownerId, visibility })
    .returning();

  return toMeta(row!);
}

/**
 * The ownership check for metadata writes, without loading the scene.
 *
 * `null` means "no such board" (404); a row with a different owner means
 * "not yours" (403). Boards created before accounts existed have a null owner
 * and are therefore writable by nobody — they remain reachable by link, which
 * is what they always were.
 */
export async function boardOwner(
  id: string,
): Promise<{ ownerId: string | null } | null> {
  if (!isUuid(id)) return null;

  const [row] = await db
    .select({ ownerId: boards.ownerId })
    .from(boards)
    .where(eq(boards.id, id));

  return row ?? null;
}

/**
 * The owner's display name, so a guest waiting at the door knows who has to let
 * them in. A board with no owner (pre-accounts) has nobody to name.
 */
export async function boardHostName(
  ownerId: string | null,
): Promise<string | null> {
  if (ownerId === null || !isUuid(ownerId)) return null;

  const [row] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, ownerId));

  return row?.name ?? null;
}

export async function getBoard(id: string): Promise<BoardMeta | null> {
  if (!isUuid(id)) return null;

  const [row] = await db.select().from(boards).where(eq(boards.id, id));
  return row ? toMeta(row) : null;
}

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

type BoardPatch = {
  title?: string;
  visibility?: BoardVisibility;
};

/**
 * Metadata writes. Every patch bumps `updatedAt` so the gallery's ordering
 * reflects the last thing that actually happened to the board.
 */
export async function updateBoard(
  id: string,
  patch: BoardPatch,
): Promise<BoardMeta | null> {
  if (!isUuid(id)) return null;

  const set: Partial<typeof boards.$inferInsert> = { updatedAt: new Date() };
  if (patch.title !== undefined) set.title = normalizeTitle(patch.title);
  if (patch.visibility !== undefined) set.visibility = patch.visibility;

  const [row] = await db
    .update(boards)
    .set(set)
    .where(eq(boards.id, id))
    .returning();

  return row ? toMeta(row) : null;
}

export async function deleteBoard(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;

  // Blobs are named by content and shared across boards, so note which ones
  // this board used before its rows cascade away, then collect the ones nothing
  // else names.
  const shas = await db
    .selectDistinct({ sha256: boardFiles.sha256 })
    .from(boardFiles)
    .where(eq(boardFiles.boardId, id));

  const rows = await db
    .delete(boards)
    .where(eq(boards.id, id))
    .returning({ id: boards.id });

  if (rows.length === 0) return false;

  for (const row of shas) {
    if (row.sha256) await removeBlobIfUnreferenced(row.sha256);
  }

  return true;
}

/** Deletes a blob only once no row names it: dedupe means it may have siblings. */
export async function removeBlobIfUnreferenced(sha256: string): Promise<void> {
  const [stillNamed] = await db
    .select({ id: boardFiles.id })
    .from(boardFiles)
    .where(eq(boardFiles.sha256, sha256))
    .limit(1);

  if (!stillNamed) await fileStore.remove(sha256);
}

export async function loadScene(boardId: string): Promise<{
  elements: SceneElement[];
  files: SceneFile[];
  /** Decoded size of each file, for the room's quota. */
  fileSizes: Record<string, number>;
} | null> {
  if (!isUuid(boardId)) return null;

  const [board] = await db
    .select({ elements: boards.elements })
    .from(boards)
    .where(eq(boards.id, boardId));

  if (!board) return null;

  const fileRows = await db
    .select()
    .from(boardFiles)
    .where(eq(boardFiles.boardId, boardId));

  // One disk read per file, in parallel: a board's welcome is only as slow as
  // its slowest image, not the sum of them.
  const files = await Promise.all(fileRows.map(fileFromRow));
  const fileSizes: Record<string, number> = {};

  files.forEach((file, index) => {
    if (!file) return;
    const row = fileRows[index]!;
    fileSizes[file.id] = row.sizeBytes ?? dataUrlByteLength(file.dataURL);
  });

  return {
    elements: board.elements,
    files: files.filter((file): file is SceneFile => file !== null),
    fileSizes,
  };
}

/**
 * Drops file rows the scene no longer references.
 *
 * Storage should follow the canvas, not its history. Deleting an image leaves
 * its row behind, and a row is what keeps a blob alive — so without this a
 * board only ever grows. Reconcile once the scene has settled (room eviction,
 * or `repair:files`), and the bytes on disk are what is on the board now.
 *
 * Safe to be aggressive: the client re-sends a file the server is missing when
 * an element still points at it, so a wrong call costs a re-upload, never a
 * blank image.
 */
export async function reconcileBoardFiles(
  boardId: string,
  elements: readonly SceneElement[],
): Promise<{ removed: number; bytes: number }> {
  const referenced = referencedFileIds(elements);

  const rows = await db
    .select()
    .from(boardFiles)
    .where(eq(boardFiles.boardId, boardId));

  const stale = rows.filter((row) => !referenced.has(row.id));
  if (stale.length === 0) return { removed: 0, bytes: 0 };

  await db
    .delete(boardFiles)
    .where(
      and(
        eq(boardFiles.boardId, boardId),
        inArray(
          boardFiles.id,
          stale.map((row) => row.id),
        ),
      ),
    );

  let bytes = 0;
  for (const row of stale) {
    bytes += row.sizeBytes ?? 0;
    if (row.sha256) await removeBlobIfUnreferenced(row.sha256);
  }

  return { removed: stale.length, bytes };
}

/**
 * Rebuilds one row's data URL, adopting a pre-blob-store row on the way.
 *
 * A file whose bytes cannot be found is dropped rather than failing the load:
 * one missing image should cost one image, not the whole board.
 */
async function fileFromRow(row: BoardFileRow): Promise<SceneFile | null> {
  const meta = {
    id: row.id,
    mimeType: row.mimeType,
    created: row.createdAt.getTime(),
    version: row.version === null ? undefined : Number(row.version),
  };

  if (row.sha256) {
    const bytes = await fileStore.read(row.sha256);
    if (!bytes) {
      console.error(
        `[files] blob ${row.sha256} for board ${row.boardId}/${row.id} is missing`,
      );
      return null;
    }
    return { ...meta, dataURL: toDataUrl(row.mimeType, bytes) };
  }

  // Legacy row: the bytes are still in the table. Hand them back as they are and
  // move them to the store in the background, so this happens once per file.
  if (!row.dataUrl) return null;

  const decoded = decodeDataUrl(row.dataUrl);
  if (decoded) void adoptFile(row, decoded.bytes);

  return { ...meta, dataURL: row.dataUrl };
}

async function adoptFile(row: BoardFileRow, bytes: Uint8Array): Promise<void> {
  try {
    const blob = await fileStore.put(bytes);
    await db
      .update(boardFiles)
      .set({ sha256: blob.sha256, sizeBytes: blob.sizeBytes, dataUrl: null })
      .where(and(eq(boardFiles.boardId, row.boardId), eq(boardFiles.id, row.id)));
  } catch (error) {
    console.error(
      `[files] could not adopt board ${row.boardId}/${row.id}`,
      error,
    );
  }
}

export async function saveScene(
  boardId: string,
  elements: readonly SceneElement[],
): Promise<void> {
  await db
    .update(boards)
    .set({ elements: [...elements], updatedAt: new Date() })
    .where(eq(boards.id, boardId));
}

function toBoardComment(row: BoardCommentRow): BoardComment {
  return {
    id: row.id,
    parentId: row.parentId,
    x: row.x,
    y: row.y,
    body: row.body,
    authorId: row.authorId,
    authorName: row.authorName,
    authorKind: row.authorKind,
    resolved: row.resolved,
    createdAt: row.createdAt.toISOString(),
  };
}

function toChatMessage(row: BoardChatMessageRow): ChatMessage {
  return {
    id: row.id,
    body: row.body,
    authorId: row.authorId,
    authorName: row.authorName,
    authorKind: row.authorKind,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * How many lines one history page carries.
 *
 * Small enough that a page paints in a frame and a long scrollback costs a few
 * bounded round trips, rather than one enormous message that stalls the tab.
 */
const CHAT_PAGE_SIZE = 50;

/**
 * Everything the board's annotations hold, for a room's in-memory copy.
 *
 * Comments come oldest-first so a thread reads in the order it was written.
 * Chat is capped to the newest `MAX_CHAT_HISTORY` rows (newest-first by the
 * query, then reversed) so a board that has been talked on for a year still
 * loads in one bounded response. One row past the window is fetched to learn
 * whether older lines exist, which is what `chatHasOlder` tells the client.
 */
export async function loadAnnotations(boardId: string): Promise<{
  comments: BoardComment[];
  chat: ChatMessage[];
  chatHasOlder: boolean;
}> {
  if (!isUuid(boardId)) return { comments: [], chat: [], chatHasOlder: false };

  const [commentRows, chatRows] = await Promise.all([
    db
      .select()
      .from(boardComments)
      .where(eq(boardComments.boardId, boardId))
      .orderBy(asc(boardComments.createdAt))
      .limit(MAX_COMMENTS_PER_BOARD),
    db
      .select()
      .from(boardChatMessages)
      .where(eq(boardChatMessages.boardId, boardId))
      .orderBy(desc(boardChatMessages.createdAt), desc(boardChatMessages.id))
      .limit(MAX_CHAT_HISTORY + 1),
  ]);

  return {
    comments: commentRows.map(toBoardComment),
    chat: chatRows
      .slice(0, MAX_CHAT_HISTORY)
      .reverse()
      .map(toChatMessage),
    chatHasOlder: chatRows.length > MAX_CHAT_HISTORY,
  };
}

/**
 * One page of chat older than `before`, newest page first when it is null.
 *
 * Keyset rather than offset: the conversation keeps growing while it is being
 * read, and an offset would shift under the reader and repeat or skip a line.
 * The comparison is on `(createdAt, id)` — the same order the client merges in,
 * so a page can never land on the wrong side of something already on screen.
 */
export async function loadChatPage(
  boardId: string,
  before: ChatCursor | null,
): Promise<{ messages: ChatMessage[]; hasMore: boolean }> {
  if (!isUuid(boardId)) return { messages: [], hasMore: false };

  const rows = await db
    .select()
    .from(boardChatMessages)
    .where(
      before
        ? and(
            eq(boardChatMessages.boardId, boardId),
            or(
              lt(boardChatMessages.createdAt, new Date(before.createdAt)),
              and(
                eq(boardChatMessages.createdAt, new Date(before.createdAt)),
                lt(boardChatMessages.id, before.id),
              ),
            ),
          )
        : eq(boardChatMessages.boardId, boardId),
    )
    .orderBy(desc(boardChatMessages.createdAt), desc(boardChatMessages.id))
    .limit(CHAT_PAGE_SIZE + 1);

  return {
    messages: rows.slice(0, CHAT_PAGE_SIZE).reverse().map(toChatMessage),
    hasMore: rows.length > CHAT_PAGE_SIZE,
  };
}

/**
 * Writes one comment. `onConflictDoNothing` makes a retried create idempotent:
 * the id is the client's, so a reconnect that re-sends what it already sent must
 * not fail or, worse, overwrite an author the server assigned.
 */
export async function saveComment(
  boardId: string,
  comment: BoardComment,
): Promise<void> {
  await db
    .insert(boardComments)
    .values({
      id: comment.id,
      boardId,
      parentId: comment.parentId,
      x: comment.x,
      y: comment.y,
      body: comment.body,
      authorId: comment.authorId,
      authorName: comment.authorName,
      authorKind: comment.authorKind,
      resolved: comment.resolved,
      createdAt: new Date(comment.createdAt),
    })
    .onConflictDoNothing();
}

export async function saveCommentResolved(
  boardId: string,
  id: string,
  resolved: boolean,
): Promise<void> {
  await db
    .update(boardComments)
    .set({ resolved })
    .where(and(eq(boardComments.boardId, boardId), eq(boardComments.id, id)));
}

/** Deletes whole threads (a root plus its replies) in one statement. */
export async function deleteComments(
  boardId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await db
    .delete(boardComments)
    .where(
      and(eq(boardComments.boardId, boardId), inArray(boardComments.id, [...ids])),
    );
}

/** Appends one chat line, idempotently for the same reason comments are. */
export async function saveChatMessage(
  boardId: string,
  message: ChatMessage,
): Promise<void> {
  await db
    .insert(boardChatMessages)
    .values({
      id: message.id,
      boardId,
      body: message.body,
      authorId: message.authorId,
      authorName: message.authorName,
      authorKind: message.authorKind,
      createdAt: new Date(message.createdAt),
    })
    .onConflictDoNothing();
}

export async function saveFiles(
  boardId: string,
  files: readonly SceneFile[],
): Promise<void> {
  if (files.length === 0) return;

  const rows: (typeof boardFiles.$inferInsert)[] = [];

  for (const file of files) {
    const decoded = decodeDataUrl(file.dataURL);
    if (!decoded) {
      // Refusing here keeps the row honest: a row names a blob, so a row
      // without bytes would be a picture that never renders.
      console.error(`[files] board ${boardId} sent ${file.id} without a data URL`);
      continue;
    }

    // Bytes first, row second: a blob nobody names is collectable, while a row
    // with no blob would read as a broken image.
    const blob = await fileStore.put(decoded.bytes);
    rows.push({
      id: file.id,
      boardId,
      mimeType: file.mimeType,
      sha256: blob.sha256,
      sizeBytes: blob.sizeBytes,
      version: file.version === undefined ? null : String(file.version),
    });
  }

  if (rows.length === 0) return;

  await db.insert(boardFiles).values(rows).onConflictDoNothing();
}

export async function listFileIds(boardId: string): Promise<string[]> {
  const rows = await db
    .select({ id: boardFiles.id })
    .from(boardFiles)
    .where(eq(boardFiles.boardId, boardId));

  return rows.map((row) => row.id);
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

// --- Invitations ------------------------------------------------------

function inviteTtlMs(): number {
  return env.inviteTtlDays * 24 * 60 * 60 * 1000;
}

export async function listBoardInvites(
  boardId: string,
): Promise<PendingInvite[]> {
  if (!isUuid(boardId)) return [];

  const rows = await db
    .select({
      id: boardInvites.id,
      email: boardInvites.email,
      createdAt: boardInvites.createdAt,
      expiresAt: boardInvites.expiresAt,
    })
    .from(boardInvites)
    .where(
      and(eq(boardInvites.boardId, boardId), gt(boardInvites.expiresAt, new Date())),
    )
    .orderBy(desc(boardInvites.createdAt));

  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  }));
}

/**
 * Creates (or replaces) the pending invitation for one address.
 *
 * One live link per address: re-inviting overwrites the row, so an old email
 * cannot be used after a new one is sent. `createdAt` is reset with it, because
 * the row now represents the new link.
 */
export async function createBoardInvite(input: {
  boardId: string;
  email: string;
  invitedBy: string;
}): Promise<{ token: string; expiresAt: string }> {
  const email = input.email.trim().toLowerCase();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + inviteTtlMs());

  await db
    .insert(boardInvites)
    .values({
      boardId: input.boardId,
      email,
      tokenHash: hashToken(token),
      invitedBy: input.invitedBy,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: [boardInvites.boardId, boardInvites.email],
      set: {
        tokenHash: hashToken(token),
        invitedBy: input.invitedBy,
        createdAt: new Date(),
        expiresAt,
      },
    });

  return { token, expiresAt: expiresAt.toISOString() };
}

export async function revokeBoardInvite(
  boardId: string,
  inviteId: string,
): Promise<boolean> {
  if (!isUuid(boardId) || !isUuid(inviteId)) return false;

  const rows = await db
    .delete(boardInvites)
    .where(
      and(eq(boardInvites.boardId, boardId), eq(boardInvites.id, inviteId)),
    )
    .returning({ id: boardInvites.id });

  return rows.length > 0;
}

/** A live invitation, or `null` for unknown, used and expired alike. */
export async function findBoardInvite(token: string): Promise<{
  id: string;
  boardId: string;
  boardTitle: string;
  email: string;
  expiresAt: string;
} | null> {
  if (token.length === 0) return null;

  const [row] = await db
    .select({
      id: boardInvites.id,
      boardId: boardInvites.boardId,
      boardTitle: boards.title,
      email: boardInvites.email,
      expiresAt: boardInvites.expiresAt,
    })
    .from(boardInvites)
    .innerJoin(boards, eq(boards.id, boardInvites.boardId))
    .where(eq(boardInvites.tokenHash, hashToken(token)));

  if (!row) return null;
  if (row.expiresAt.getTime() <= Date.now()) return null;

  return {
    id: row.id,
    boardId: row.boardId,
    boardTitle: row.boardTitle,
    email: row.email,
    expiresAt: row.expiresAt.toISOString(),
  };
}

export type AcceptInviteResult =
  | { ok: true; boardId: string }
  | { ok: false; reason: "invalid" | "email" | "banned" };

/**
 * Redeems a link for one account.
 *
 * The address has to match: an invitation grants access to an email, and
 * otherwise a forwarded link would be a grant to whoever received it. Accepting
 * deletes the row, so a link works once — the membership row is the durable
 * thing afterwards.
 */
export async function acceptBoardInvite(
  token: string,
  user: { id: string; email: string },
): Promise<AcceptInviteResult> {
  const invite = await findBoardInvite(token);
  if (!invite) return { ok: false, reason: "invalid" };

  if (invite.email !== user.email.trim().toLowerCase()) {
    return { ok: false, reason: "email" };
  }

  if (await isBoardBanned(invite.boardId, user.id)) {
    return { ok: false, reason: "banned" };
  }

  await addBoardMember(invite.boardId, user.id);
  await db.delete(boardInvites).where(eq(boardInvites.id, invite.id));

  return { ok: true, boardId: invite.boardId };
}
