import Link from "next/link";
import { adminListHref } from "@/lib/admin-href";

/**
 * Server-rendered paging footer: a range, a page number and two links. It is
 * deliberately not infinite scroll — an operator needs to know where they are
 * and how much is left, and a URL that names the page is shareable.
 */
export function Pagination({
  basePath,
  params,
  page,
  pageSize,
  total,
}: {
  basePath: string;
  params: Record<string, string | undefined>;
  page: number;
  pageSize: number;
  total: number;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  const previous =
    page > 1 ? adminListHref(basePath, params, page - 1) : null;
  const next = page < pages ? adminListHref(basePath, params, page + 1) : null;

  return (
    <nav
      aria-label="Pagination"
      className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3"
    >
      <span className="font-mono text-[11px] tabular-nums text-muted">
        {total === 0
          ? "Nothing to show"
          : `${start}–${end} of ${total.toLocaleString("en-US")}`}
      </span>

      <div className="flex items-center gap-2">
        {previous ? (
          <Link
            href={previous}
            className="h-7 rounded-control border border-line px-2 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
          >
            Previous
          </Link>
        ) : (
          <span
            aria-disabled="true"
            className="h-7 rounded-control border border-line px-2 text-[11px] text-muted opacity-60"
          >
            Previous
          </span>
        )}

        <span className="font-mono text-[11px] tabular-nums text-secondary">
          Page {page} / {pages}
        </span>

        {next ? (
          <Link
            href={next}
            className="h-7 rounded-control border border-line px-2 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
          >
            Next
          </Link>
        ) : (
          <span
            aria-disabled="true"
            className="h-7 rounded-control border border-line px-2 text-[11px] text-muted opacity-60"
          >
            Next
          </span>
        )}
      </div>
    </nav>
  );
}
