import type { BoardListItem } from "@qqdraw/shared";
import { deleteBoardAction } from "@/app/actions";
import { Skeleton } from "@/components/skeleton";
import { formatRelativeTime } from "@/lib/format";

function BoardCard({ board }: { board: BoardListItem }) {
  return (
    <li className="group relative">
      {/*
        A plain anchor, not `Link`: opening a board is a fresh document on
        purpose. The board's address carries its id, and analytics never run
        there, which only holds if the tag is not already loaded in the page
        being navigated away from. One extra load keeps that promise.
      */}
      <a
        href={`/b/${board.id}`}
        className="flex h-full flex-col justify-between gap-8 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-line-strong"
      >
        <h3 className="line-clamp-2 pr-8 text-sm leading-snug font-medium text-ink">
          {board.title}
        </h3>

        <div className="flex items-center justify-between gap-3 font-mono text-[11px] tabular-nums text-muted">
          <span className="flex items-center gap-1.5">
            {board.visibility === "private" ? (
              <span
                className="inline-flex items-center gap-1 text-[10px] tracking-[0.04em] uppercase"
                title="Only you and invited members can open this board"
              >
                <svg
                  width="9"
                  height="9"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="5" y="11" width="14" height="9" rx="1.5" />
                  <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                </svg>
                Private
              </span>
            ) : null}
            <span>
              {board.elementCount === 0
                ? "empty"
                : `${board.elementCount} ${board.elementCount === 1 ? "item" : "items"}`}
            </span>
          </span>
          <span>{formatRelativeTime(board.updatedAt)}</span>
        </div>
      </a>

      <form action={deleteBoardAction} className="absolute top-3 right-3">
        <input type="hidden" name="id" value={board.id} />
        <button
          type="submit"
          aria-label={`Delete ${board.title}`}
          title="Delete board"
          className="grid size-6 place-items-center rounded-control border border-line bg-surface text-muted opacity-0 transition-colors group-hover:opacity-100 hover:border-line-strong hover:text-ink focus-visible:opacity-100"
        >
          <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
            <path
              d="M2.5 2.5l7 7m0-7l-7 7"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </form>
    </li>
  );
}

export function BoardGrid({ boards }: { boards: BoardListItem[] }) {
  if (boards.length === 0) {
    return (
      <div className="rounded-card border border-dashed border-line bg-surface-subtle px-6 py-14 text-center">
        <p className="text-sm font-medium">Nothing pinned yet</p>
        <p className="mx-auto mt-2 max-w-sm text-xs leading-relaxed text-secondary">
          Create a board above, then drop in screenshots, swatches and scribbles.
          New boards are private until you invite someone or make one public.
        </p>
      </div>
    );
  }

  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {boards.map((board) => (
        <BoardCard key={board.id} board={board} />
      ))}
    </ul>
  );
}

export function BoardGridSkeleton() {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <li
          key={index}
          className="flex h-[132px] flex-col justify-between rounded-card border border-line bg-surface p-4 shadow-card"
        >
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-3/4 rounded-card" />
            <Skeleton className="h-3.5 w-1/2 rounded-card" />
          </div>

          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-2.5 w-16 rounded-card" />
            <Skeleton className="h-2.5 w-10 rounded-card" />
          </div>
        </li>
      ))}
    </ul>
  );
}
