import { Suspense } from "react";
import { CreateBoardForm } from "@/components/gallery/create-board-form";
import {
  BoardGrid,
  BoardGridSkeleton,
} from "@/components/gallery/board-grid";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { serverApi } from "@/lib/api";

async function Boards() {
  const boards = await serverApi.listBoards();
  return <BoardGrid boards={boards} />;
}

export default function HomePage() {
  return (
    <div className="grid-surface min-h-dvh bg-canvas">
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-5 pb-10 sm:px-8">
        <header className="flex h-10 items-center justify-between border-b border-line">
          <div className="flex items-center gap-2 text-xs text-secondary">
            <span className="grid size-4 place-items-center rounded-card bg-ink text-[10px] font-medium text-surface">
              Q
            </span>
            <span>Workspace</span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-muted"
              aria-hidden="true"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
            <span className="font-medium text-ink">Boards</span>
          </div>

          <ThemeToggle />
        </header>

        <section className="max-w-xl pt-12">
          <h1 className="text-3xl leading-tight font-semibold tracking-tight">
            qqdraw
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-secondary">
            A shared mood board. Pin references, screenshots and scribbles to a
            canvas, and watch everyone&rsquo;s cursors move in realtime.
          </p>
        </section>

        <CreateBoardForm />

        <section className="mt-12">
          <div className="mb-4 flex items-baseline justify-between border-b border-line pb-2">
            <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
              Boards
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-muted">
              saved live
            </span>
          </div>

          <Suspense fallback={<BoardGridSkeleton />}>
            <Boards />
          </Suspense>
        </section>

        <footer className="mt-auto border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
          Boards are unlisted but public: anyone with the link can join and edit.
          Everything is saved to Postgres as you draw.
        </footer>
      </div>
    </div>
  );
}
