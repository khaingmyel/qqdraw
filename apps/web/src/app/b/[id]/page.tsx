import { notFound } from "next/navigation";
import { BoardScreen } from "@/components/board/board-screen";
import { serverApi } from "@/lib/server-api";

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

  if (!board) notFound();

  return <BoardScreen board={board} />;
}
