import type { BoardComment, ChatMessage, ClientMessage } from "@qqdraw/shared";
import {
  deleteComments,
  loadChatPage,
  saveChatMessage,
  saveComment,
  saveCommentResolved,
} from "../boards/service.ts";
import type { Room } from "./rooms.ts";
import { type ActiveSession, send } from "./state.ts";

type CommentMessage = Extract<ClientMessage, { t: "comment" }>;
type CommentResolveMessage = Extract<ClientMessage, { t: "comment-resolve" }>;
type CommentDeleteMessage = Extract<ClientMessage, { t: "comment-delete" }>;
type ChatMessageInbound = Extract<ClientMessage, { t: "chat" }>;
type ChatHistoryMessage = Extract<ClientMessage, { t: "chat-history" }>;

export function handleComment(
  session: ActiveSession,
  message: CommentMessage,
  room: Room,
): void {
  // A reply may only answer a root that this board still holds. Anything
  // else is a stale tab or a forged parent, and either way there is no
  // thread for it to join.
  if (message.parentId !== null) {
    const parent = room.getComment(message.parentId);
    if (!parent || parent.parentId !== null) {
      send(session, {
        t: "error",
        code: "comment-not-found",
        message: "That comment thread is no longer on the board",
      });
      return;
    }
  }

  const comment: BoardComment = {
    id: message.id,
    parentId: message.parentId,
    x: message.x,
    y: message.y,
    body: message.body,
    resolved: false,
    // The author is the connection, never what the frame claimed.
    authorId: session.userId,
    authorName: session.name ?? "Guest",
    authorKind: "human",
    createdAt: new Date().toISOString(),
  };

  const appended = room.addComment(comment);
  if (appended === "duplicate") return;
  if (appended === "full") {
    send(session, {
      t: "error",
      code: "board-full",
      message: "This board has too many comments. Resolve or delete some.",
    });
    return;
  }

  room.broadcast({ t: "comment", comment });
  void saveComment(room.boardId, comment).catch((error) => {
    console.error(`[room ${room.boardId}] failed to persist comment`, error);
  });
}

export function handleCommentResolve(
  message: CommentResolveMessage,
  room: Room,
): void {
  const comment = room.getComment(message.id);
  if (!comment) return;

  // Resolving is a property of the thread, so a reply resolves its root and
  // the client is told about the root it can actually render.
  const rootId = comment.parentId ?? comment.id;
  const root = room.resolveComment(rootId, message.resolved);
  if (!root) return;

  room.broadcast({ t: "comment", comment: root });
  void saveCommentResolved(room.boardId, rootId, message.resolved).catch(
    (error) => {
      console.error(
        `[room ${room.boardId}] failed to persist comment resolution`,
        error,
      );
    },
  );
}

export function handleCommentDelete(
  session: ActiveSession,
  message: CommentDeleteMessage,
  room: Room,
): void {
  const comment = room.getComment(message.id);
  if (!comment) return;

  // Deleting is the author's call, or the owner's when the author has gone.
  if (!session.isOwner && comment.authorId !== session.userId) {
    send(session, {
      t: "error",
      code: "not-author",
      message: "Only the author or the board's owner can delete a comment",
    });
    return;
  }

  const removed = room.deleteComment(comment.id);
  if (removed.length === 0) return;

  room.broadcast({ t: "comments-deleted", ids: removed });
  void deleteComments(room.boardId, removed).catch((error) => {
    console.error(`[room ${room.boardId}] failed to delete comments`, error);
  });
}

export function handleChat(
  session: ActiveSession,
  message: ChatMessageInbound,
  room: Room,
): void {
  const line: ChatMessage = {
    id: message.id,
    body: message.body,
    authorId: session.userId,
    authorName: session.name ?? "Guest",
    authorKind: "human",
    createdAt: new Date().toISOString(),
  };

  // A repeat is a retry, not a second line: the room drops it and nobody is
  // told twice.
  if (!room.addChat(line)) return;

  room.broadcast({ t: "chat", message: line });
  void saveChatMessage(room.boardId, line).catch((error) => {
    console.error(`[room ${room.boardId}] failed to persist chat`, error);
  });
}

export async function handleChatHistory(
  session: ActiveSession,
  message: ChatHistoryMessage,
  room: Room,
): Promise<void> {
  // Read from Postgres rather than from the room: the room keeps a bounded
  // window, and the whole point of asking is to get behind it. The query is
  // keyset, so a line written while this page is in flight cannot shift it.
  try {
    const page = await loadChatPage(room.boardId, message.before);
    send(session, {
      t: "chat-history",
      messages: page.messages,
      hasMore: page.hasMore,
    });
  } catch (error) {
    console.error(`[room ${room.boardId}] failed to read chat history`, error);
    send(session, {
      t: "error",
      code: "chat-history",
      message: "Could not load older messages",
    });
  }
}
