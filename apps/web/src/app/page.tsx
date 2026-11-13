import { Suspense } from "react";
import { CreateBoardForm } from "@/components/gallery/create-board-form";
import {
  BoardGrid,
  BoardGridSkeleton,
} from "@/components/gallery/board-grid";
import { serverApi } from "@/lib/api";

async function Boards() {
  const boards = await serverApi.listBoards();
  return <BoardGrid boards={boards} />;
}

export default function HomePage() {
  return (
    <div className="paper-grid min-h-dvh">
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-5 pb-14 sm:px-8">
        <header className="flex items-start justify-between gap-6 pt-10 pb-8 sm:pt-16">
          <div>
            <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              <span className="size-1.5 rounded-full bg-emerald-600" />
              Multiplayer
            </p>
            <h1 className="font-display text-5xl leading-none tracking-tight sm:text-6xl">
              qqdraw
            </h1>
            <p className="mt-4 max-w-md text-pretty text-sm leading-relaxed text-muted">
              A shared mood board. Pin references, screenshots and scribbles to
              a canvas, and watch everyone&rsquo;s cursors move in realtime.
            </p>
          </div>
        </header>

        <CreateBoardForm />

        <section className="mt-12">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
              Your boards
            </h2>
          </div>

          <Suspense fallback={<BoardGridSkeleton />}>
            <Boards />
          </Suspense>
        </section>

        <footer className="mt-auto pt-14 text-xs leading-relaxed text-muted">
          Boards are unlisted but public: anyone with the link can join and edit.
          Everything is saved to Postgres as you draw.
        </footer>
      </div>
    </div>
  );
}
