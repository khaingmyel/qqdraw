import type { Metadata } from "next";
import "@excalidraw/excalidraw/index.css";
import "@/styles/canvas.css";
import { LocalBoard } from "@/components/local/local-board";
import { currentSession } from "@/lib/session";
import { pageMetadata } from "@/lib/site";

/**
 * A board with no account behind it. Nothing here is indexable: it holds
 * whatever the visitor drew and has no useful text of its own.
 */
export const metadata: Metadata = pageMetadata({
  title: "Draw without an account — qqdraw",
  description:
    "A board that lives in this browser only. Draw first, sign in later if you want to keep it.",
  index: false,
});

/**
 * The header shows a different button depending on whether there is a session,
 * so this cannot be a static page.
 */
export const instant = false;

export default async function LocalPage({ searchParams }: PageProps<"/local">) {
  const { keep } = await searchParams;
  const { user } = await currentSession();

  return (
    <LocalBoard signedIn={user !== null} keepRequested={keep === "1"} />
  );
}
