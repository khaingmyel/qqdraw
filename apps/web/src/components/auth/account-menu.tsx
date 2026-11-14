import { initialsFor } from "@qqdraw/shared";
import Link from "next/link";
import { currentSession } from "@/lib/session";
import { SignOutButton } from "./sign-out-button";

/**
 * Who you are, and the way out.
 *
 * Deliberately achromatic: an avatar's *identity colour* is a collaboration
 * signal (docs/design-system.md §6), and your own account chip is chrome.
 *
 * The chip is a link to `/account`, where the data controls live. Sign-out stays
 * a button beside it: two different intentions should not share one target.
 */
export async function AccountMenu() {
  const { user } = await currentSession();
  if (!user) return null;

  return (
    <div className="flex items-center gap-2">
      <Link
        href="/account"
        aria-label={`Account: ${user.name}`}
        title={`${user.email} — account, data and sessions`}
        className="flex items-center gap-2 rounded-control transition-opacity hover:opacity-75"
      >
        <span
          aria-hidden="true"
          className="grid size-6 place-items-center rounded-full border border-line bg-surface-subtle text-[10px] font-semibold tracking-wide uppercase"
        >
          {initialsFor(user.name)}
        </span>
        <span className="hidden text-xs text-secondary sm:inline">
          {user.name}
        </span>
      </Link>
      <SignOutButton />
    </div>
  );
}
