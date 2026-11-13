import type { BoardListItem } from "@qqdraw/shared";
import Link from "next/link";
import { deleteBoardAction } from "@/app/actions";
import { formatRelativeTime } from "@/lib/format";

function BoardCard({ board }: { board: BoardListItem }) {
  return (
    <li className="group relative">
      <Link
        href={`/b/${board.id}`}
        className="flex h-full flex-col justify-between gap-8 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-line-strong"
      >
        <h3 className="line-clamp-2 pr-8 text-sm leading-snug font-medium text-ink">
          {board.title}
        </h3>

        <div className="flex items-center justify-between gap-3 font-mono text-[11px] tabular-nums text-muted">
          <span>
            {board.elementCount === 0
              ? "empty"
              : `${board.elementCount} ${board.elementCount === 1 ? "item" : "items"}`}
          </span>
          <span>{formatRelativeTime(board.updatedAt)}</span>
        </div>
      </Link>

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
          Invite someone with the share link.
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
      {[0, 1, 2].map((index) => (
        <li
          key={index}
          className="h-[132px] animate-pulse rounded-card border border-line bg-surface"
        />
      ))}
    </ul>
  );
}
