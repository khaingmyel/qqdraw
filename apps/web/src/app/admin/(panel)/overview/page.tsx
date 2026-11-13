import type { AdminBoardListItem, AdminUserListItem } from "@qqdraw/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeading } from "@/components/admin/page-heading";
import { StatsStrip } from "@/components/admin/stats-strip";
import { cachedAdminStats } from "@/lib/admin-data";
import { formatRelativeTime } from "@/lib/format";
import { serverApi } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "Overview — Platform admin",
};

/**
 * The panel's landing section: the measurements an operator checks first, then
 * the newest of each thing so the dashboard is useful before anyone types a
 * search. Full lists live one section over.
 */
function RecentAccounts({ items }: { items: AdminUserListItem[] }) {
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-3 border-b border-line pb-2">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Newest accounts
        </h2>
        <Link
          href="/admin/accounts"
          className="font-mono text-[10px] tracking-[0.04em] text-muted uppercase transition-colors hover:text-ink"
        >
          View all
        </Link>
      </div>

      {items.length === 0 ? (
        <p className="py-4 text-xs text-muted">No accounts yet.</p>
      ) : (
        <ul>
          {items.map((user) => (
            <li
              key={user.id}
              className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-[13px] text-ink">
                  {user.name}
                </span>
                <span className="block truncate font-mono text-[11px] text-muted">
                  {user.email}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[11px] text-muted">
                {formatRelativeTime(user.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RecentBoards({ items }: { items: AdminBoardListItem[] }) {
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-3 border-b border-line pb-2">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Recently edited boards
        </h2>
        <Link
          href="/admin/boards"
          className="font-mono text-[10px] tracking-[0.04em] text-muted uppercase transition-colors hover:text-ink"
        >
          View all
        </Link>
      </div>

      {items.length === 0 ? (
        <p className="py-4 text-xs text-muted">No boards yet.</p>
      ) : (
        <ul>
          {items.map((board) => (
            <li
              key={board.id}
              className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-[13px] text-ink">
                  {board.title}
                </span>
                <span className="block truncate font-mono text-[11px] text-muted">
                  {board.ownerName ?? "unowned"}
                  {board.ownerEmail ? ` · ${board.ownerEmail}` : ""}
                </span>
              </span>
              <span className="flex shrink-0 items-baseline gap-2 font-mono text-[11px] text-muted">
                <span className="tracking-[0.04em] uppercase">
                  {board.visibility}
                </span>
                <span>{formatRelativeTime(board.updatedAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function OverviewData() {
  const api = await serverApi();
  const [stats, accounts, boards] = await Promise.all([
    cachedAdminStats(),
    api.listAdminUsers({ pageSize: 5 }),
    api.listAdminBoards({ pageSize: 5 }),
  ]);

  return (
    <>
      <StatsStrip stats={stats} />
      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        <RecentAccounts items={accounts.items} />
        <RecentBoards items={boards.items} />
      </div>
    </>
  );
}

function OverviewSkeleton() {
  return (
    <div aria-hidden="true">
      <div className="mt-8 h-[104px] rounded-card border border-line bg-surface" />
      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        <div className="h-44 rounded-card border border-line bg-surface" />
        <div className="h-44 rounded-card border border-line bg-surface" />
      </div>
    </div>
  );
}

export default function OverviewPage() {
  return (
    <div className="pb-10">
      <PageHeading
        eyebrow="Platform / admin"
        title="Administration"
        description="Every account, board and administrator on the platform. Search a section for one record, or use the overview to see the shape of the whole."
      />
      <Suspense fallback={<OverviewSkeleton />}>
        <OverviewData />
      </Suspense>
    </div>
  );
}
