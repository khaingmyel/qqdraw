import type { Metadata } from "next";
import { notFound } from "next/navigation";
import "@excalidraw/excalidraw/index.css";
// Every board surface imports this: the canvas stylesheet and its overrides are
// the largest CSS in the app, and nothing but a board uses them.
import "@/styles/canvas.css";
import { BoardScreen } from "@/components/board/board-screen";
import { serverApi } from "@/lib/server-api";
import { currentSession } from "@/lib/session";
import { pageMetadata } from "@/lib/site";

/**
 * A board answers only to its link or its members, and what is on it belongs to
 * the people drawing: it is never a search result.
 */
export const metadata: Metadata = pageMetadata({
  title: "Board — qqdraw",
  description: "A board on qqdraw.",
  index: false,
});

/**
 * The board identity is only known per request, and an unknown board should
 * answer with a real 404 rather than a streamed 200. Blocking here is cheap:
 * one API round trip, and the screen is a full-viewport canvas anyway.
 */
export const instant = false;

export default async function BoardPage({ params }: PageProps<"/b/[id]">) {
  const { id } = await params;
  const api = await serverApi();
  const board = await api.getBoard(id);

  // `getBoard` already answers "not found" for a private board we may not see,
  // so this is the same 404 a missing id gets — no existence leak.
  if (!board) notFound();

  const { user, ai } = await currentSession();
  const canManage = user !== null && board.ownerId === user.id;

  return <BoardScreen board={board} canManage={canManage} ai={ai} />;
}
