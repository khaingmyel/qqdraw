import type {
  AdminBoardListItem,
  AdminPage,
  BoardVisibility,
} from "@qqdraw/shared";
import Link from "next/link";
import {
  deleteBoardAction,
  setBoardVisibilityAction,
} from "@/app/admin/actions";
import { adminListHref } from "@/lib/admin-href";
import { formatRelativeTime } from "@/lib/format";
import { Pagination } from "./pagination";
import { SearchForm } from "./search-form";

/**
 * Boards across every account, most recently edited first.
 *
 * Moderation lives here: an administrator can delete a board outright or flip
 * its visibility. Making a board private also evicts the people already in its
 * live room (the API does that), so a guest cannot keep drawing after it closes.
 */

type VisibilityFilterValue = "all" | BoardVisibility;

const VISIBILITY_OPTIONS: { value: VisibilityFilterValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "public", label: "Public" },
  { value: "private", label: "Private" },
];

function VisibilityFilter({
  value,
  query,
}: {
  value: VisibilityFilterValue;
  query: string;
}) {
  return (
    <div className="flex items-center gap-0.5 rounded-[5px] border border-line bg-surface-subtle p-0.5">
      {VISIBILITY_OPTIONS.map((option) => {
        const active = option.value === value;
        const href = adminListHref("/admin/boards", {
          q: query || undefined,
          visibility: option.value === "all" ? undefined : option.value,
        });

        return (
          <Link
            key={option.value}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`rounded-[3px] px-2 py-1 text-[11px] transition-colors ${
              active
                ? "bg-surface text-ink shadow-card"
                : "text-secondary hover:text-ink"
            }`}
          >
            {option.label}
          </Link>
        );
      })}
    </div>
  );
}

export function BoardsTable({
  result,
  query,
  visibility,
}: {
  result: AdminPage<AdminBoardListItem>;
  query: string;
  visibility: VisibilityFilterValue;
}) {
  const boards = result.items;

  return (
    <section className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
        <p className="font-mono text-[11px] tabular-nums text-muted">
          {result.total.toLocaleString("en-US")}{" "}
          {result.total === 1 ? "board" : "boards"}
          {query ? ` matching “${query}”` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <VisibilityFilter value={visibility} query={query} />
          <SearchForm
            action="/admin/boards"
            defaultValue={query}
            placeholder="Search title or owner"
            hidden={{
              visibility: visibility === "all" ? undefined : visibility,
            }}
          />
        </div>
      </div>

      {boards.length === 0 ? (
        <div className="rounded-card border border-dashed border-line bg-surface-subtle px-6 py-10 text-center">
          <p className="text-sm font-medium">No boards match</p>
          <p className="mx-auto mt-2 max-w-sm text-xs leading-relaxed text-secondary">
            {query || visibility !== "all"
              ? "Try a shorter title, name or email, or a wider visibility filter."
              : "No board exists on this platform yet."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-sm">
            <thead>
              <tr className="text-[10px] tracking-[0.08em] text-muted uppercase">
                <th className="py-2 pr-4 font-medium">Board</th>
                <th className="py-2 pr-4 font-medium">Owner</th>
                <th className="py-2 pr-4 font-medium">Visibility</th>
                <th className="py-2 pr-4 text-right font-medium">Items</th>
                <th className="py-2 pr-4 font-medium">Updated</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {boards.map((board) => (
                <tr key={board.id} className="border-t border-line align-middle">
                  <td className="py-2.5 pr-4">
                    <span className="block max-w-[22ch] truncate font-medium text-ink">
                      {board.title}
                    </span>
                    <span className="block font-mono text-[10px] text-muted">
                      {board.id.slice(0, 8)}
                    </span>
                  </td>
                  <td className="py-2.5 pr-4">
                    {board.ownerId ? (
                      <>
                        <span className="block text-[13px]">
                          {board.ownerName}
                        </span>
                        <span className="block font-mono text-[11px] text-muted">
                          {board.ownerEmail}
                        </span>
                      </>
                    ) : (
                      <span className="font-mono text-[11px] text-muted">
                        unowned
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] tracking-[0.04em] text-secondary uppercase">
                        {board.visibility}
                      </span>
                      <form
                        action={setBoardVisibilityAction}
                        className="inline-flex"
                      >
                        <input type="hidden" name="id" value={board.id} />
                        <input
                          type="hidden"
                          name="visibility"
                          value={
                            board.visibility === "private" ? "public" : "private"
                          }
                        />
                        <button
                          type="submit"
                          className="h-6 rounded-control border border-line px-2 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
                        >
                          {board.visibility === "private"
                            ? "Make public"
                            : "Make private"}
                        </button>
                      </form>
                    </div>
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono text-[11px] tabular-nums">
                    {board.elementCount}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[11px] text-muted">
                    {formatRelativeTime(board.updatedAt)}
                  </td>
                  <td className="py-2.5 text-right">
                    <form action={deleteBoardAction} className="inline-flex">
                      <input type="hidden" name="id" value={board.id} />
                      <button
                        type="submit"
                        title={`Delete “${board.title}”`}
                        className="h-6 rounded-control border border-line px-2 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
                      >
                        Delete
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pagination
        basePath="/admin/boards"
        params={{
          q: query || undefined,
          visibility: visibility === "all" ? undefined : visibility,
        }}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
      />
    </section>
  );
}
