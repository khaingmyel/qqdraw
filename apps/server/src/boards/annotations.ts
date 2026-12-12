import type { BoardComment, ChatCursor, ChatMessage } from "@qqdraw/shared";
import { MAX_CHAT_HISTORY, MAX_COMMENTS_PER_BOARD } from "@qqdraw/shared";
import { and, asc, desc, eq, inArray, lt, or } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  boardChatMessages,
  boardComments,
  type BoardChatMessageRow,
  type BoardCommentRow,
} from "../db/schema.ts";
import { isUuid } from "./shared.ts";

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
