import type { PlatformAdmin } from "@qqdraw/shared";
import { removeAdminAction } from "@/app/admin/actions";
import { formatRelativeTime } from "@/lib/format";
import { CreateAdminForm } from "./create-admin-form";

/**
 * Who else can open `/admin`.
 *
 * The last administrator and the one you are signed in as cannot be removed:
 * the API enforces both, and the buttons mirror that rule so the UI never offers
 * an action that must fail.
 */
export function AdminsTable({
  admins,
  currentAdminId,
  error,
}: {
  admins: PlatformAdmin[];
  currentAdminId: string;
  /** `?adminError=` from a refusal (self or last), rendered then dropped. */
  error?: string | null;
}) {
  return (
    <section className="mt-10">
      <div className="mb-3 border-b border-line pb-2">
        <p className="font-mono text-[11px] tabular-nums text-muted">
          {admins.length} with access
        </p>
      </div>

      {error ? (
        <p
          role="alert"
          className="mb-3 rounded-control border border-line bg-surface-subtle px-3 py-2 text-[11px] leading-relaxed text-secondary"
        >
          {error}
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-left text-sm">
          <thead>
            <tr className="text-[10px] tracking-[0.08em] text-muted uppercase">
              <th className="py-2 pr-4 font-medium">Username</th>
              <th className="py-2 pr-4 font-medium">Added</th>
              <th className="py-2 pr-4 font-medium">Last sign-in</th>
              <th className="py-2 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {admins.map((admin) => {
              const isSelf = admin.id === currentAdminId;
              const isLast = admins.length <= 1;

              return (
                <tr key={admin.id} className="border-t border-line align-middle">
                  <td className="py-2.5 pr-4">
                    <span className="font-mono text-[13px] text-ink">
                      {admin.username}
                    </span>
                    {isSelf ? (
                      <span className="ml-2 font-mono text-[10px] tracking-[0.04em] text-muted uppercase">
                        you
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[11px] text-secondary">
                    {formatRelativeTime(admin.createdAt)}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[11px] text-muted">
                    {admin.lastLoginAt
                      ? formatRelativeTime(admin.lastLoginAt)
                      : "never"}
                  </td>
                  <td className="py-2.5 text-right">
                    {isSelf || isLast ? (
                      <button
                        type="button"
                        disabled
                        title={
                          isSelf
                            ? "You cannot remove the account you are signed in with"
                            : "At least one administrator must remain"
                        }
                        className="h-6 rounded-control border border-line px-2 text-[11px] text-muted opacity-60"
                      >
                        Remove
                      </button>
                    ) : (
                      <form action={removeAdminAction} className="inline-flex">
                        <input type="hidden" name="id" value={admin.id} />
                        <button
                          type="submit"
                          title={`Remove ${admin.username}`}
                          className="h-6 rounded-control border border-line px-2 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
                        >
                          Remove
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <h3 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Add an administrator
        </h3>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          A username (3–64 characters) and a password of at least 8 characters.
          Sessions are separate from board accounts.
        </p>
        <CreateAdminForm />
      </div>
    </section>
  );
}
