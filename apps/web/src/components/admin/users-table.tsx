import type { AdminPage, AdminUserListItem } from "@qqdraw/shared";
import { deleteUserAction } from "@/app/admin/actions";
import { formatRelativeTime } from "@/lib/format";
import { Pagination } from "./pagination";
import { SearchForm } from "./search-form";

/**
 * Accounts, newest first.
 *
 * Deleting an account is the one destructive action in the product that is not
 * scoped to its owner, so the button says what it takes with it. The database
 * cascades boards, memberships, bans, invitations, files and sessions.
 */
export function UsersTable({
  result,
  query,
}: {
  result: AdminPage<AdminUserListItem>;
  query: string;
}) {
  const users = result.items;

  return (
    <section className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
        <p className="font-mono text-[11px] tabular-nums text-muted">
          {result.total.toLocaleString("en-US")}{" "}
          {result.total === 1 ? "account" : "accounts"}
          {query ? ` matching “${query}”` : ""}
        </p>
        <SearchForm
          action="/admin/accounts"
          defaultValue={query}
          placeholder="Search email or name"
        />
      </div>

      {users.length === 0 ? (
        <div className="rounded-card border border-dashed border-line bg-surface-subtle px-6 py-10 text-center">
          <p className="text-sm font-medium">No accounts match</p>
          <p className="mx-auto mt-2 max-w-sm text-xs leading-relaxed text-secondary">
            {query
              ? "Try a shorter email or name."
              : "Nobody has signed in yet."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <thead>
              <tr className="text-[10px] tracking-[0.08em] text-muted uppercase">
                <th className="py-2 pr-4 font-medium">Account</th>
                <th className="py-2 pr-4 font-medium">Plan</th>
                <th className="py-2 pr-4 text-right font-medium">Boards</th>
                <th className="py-2 pr-4 font-medium">Joined</th>
                <th className="py-2 pr-4 font-medium">Last seen</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-t border-line align-middle">
                  <td className="py-2.5 pr-4">
                    <span className="block font-medium text-ink">
                      {user.name}
                    </span>
                    <span className="block font-mono text-[11px] text-muted">
                      {user.email}
                    </span>
                  </td>
                  <td className="py-2.5 pr-4">
                    <span className="font-mono text-[11px] text-secondary">
                      {user.plan}
                    </span>
                    {user.googleLinked ? (
                      <span className="ml-2 font-mono text-[10px] tracking-[0.04em] text-muted uppercase">
                        google
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono text-[11px] tabular-nums">
                    {user.boardCount}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[11px] text-secondary">
                    {formatRelativeTime(user.createdAt)}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[11px] text-muted">
                    {user.lastSeenAt
                      ? formatRelativeTime(user.lastSeenAt)
                      : "never"}
                  </td>
                  <td className="py-2.5 text-right">
                    <form action={deleteUserAction} className="inline-flex">
                      <input type="hidden" name="id" value={user.id} />
                      <button
                        type="submit"
                        title={`Delete ${user.email} and every board it owns`}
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
        basePath="/admin/accounts"
        params={{ q: query || undefined }}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
      />
    </section>
  );
}
