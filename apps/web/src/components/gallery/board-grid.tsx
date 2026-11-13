import { colorForId, type BoardListItem } from "@qqdraw/shared";
import Link from "next/link";
import { deleteBoardAction } from "@/app/actions";
import { formatRelativeTime } from "@/lib/format";

function BoardCard({ board }: { board: BoardListItem }) {
  const accent = colorForId(board.id);

  return (
    <li className="group relative">
      <Link
        href={`/b/${board.id}`}
        className="relative flex h-full flex-col gap-6 overflow-hidden rounded-2xl border border-line bg-surface p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-md hover:shadow-ink/5"
      >
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-1 opacity-70"
          style={{ backgroundColor: accent }}
        />

        <div className="flex items-start justify-between gap-3 pt-1">
          <h3 className="line-clamp-2 pr-8 font-display text-xl leading-snug tracking-tight">
            {board.title}
          </h3>
        </div>

        <div className="mt-auto flex items-center justify-between gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full"
              style={{ backgroundColor: accent }}
            />
            {board.elementCount === 0
              ? "Empty canvas"
              : `${board.elementCount} ${board.elementCount === 1 ? "item" : "items"}`}
          </span>
          <span>{formatRelativeTime(board.updatedAt)}</span>
        </div>
      </Link>

      <form action={deleteBoardAction} className="absolute right-3 top-3">
        <input type="hidden" name="id" value={board.id} />
        <button
          type="submit"
          aria-label={`Delete ${board.title}`}
          title="Delete board"
          className="grid size-7 place-items-center rounded-full border border-line bg-surface text-muted opacity-0 transition-all hover:border-red-300 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path
              d="M2.5 2.5l7 7m0-7l-7 7"
              stroke="currentColor"
              strokeWidth="1.4"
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
      <div className="rounded-2xl border border-dashed border-line bg-surface/50 px-6 py-16 text-center">
        <p className="font-display text-xl">Nothing pinned yet</p>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
          Create a board above, then drop in screenshots, swatches and scribbles.
          Invite someone with the share link.
        </p>
      </div>
    );
  }

  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {boards.map((board) => (
        <BoardCard key={board.id} board={board} />
      ))}
    </ul>
  );
}

export function BoardGridSkeleton() {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <li
          key={index}
          className="h-[148px] animate-pulse rounded-2xl border border-line bg-surface/60"
        />
      ))}
    </ul>
  );
}
