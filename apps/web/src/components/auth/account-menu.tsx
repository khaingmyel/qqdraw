import { initialsFor } from "@qqdraw/shared";
import { currentSession } from "@/lib/session";
import { SignOutButton } from "./sign-out-button";

/**
 * Who you are, and the way out.
 *
 * Deliberately achromatic: an avatar's *identity colour* is a collaboration
 * signal (docs/design-system.md §6), and your own account chip is chrome.
 */
export async function AccountMenu() {
  const { user } = await currentSession();
  if (!user) return null;

  return (
    <div className="flex items-center gap-2">
      <span
        title={user.email}
        className="grid size-6 place-items-center rounded-full border border-line bg-surface-subtle text-[10px] font-semibold tracking-wide uppercase"
        aria-label={user.name}
      >
        {initialsFor(user.name)}
      </span>
      <span className="hidden text-xs text-secondary sm:inline">
        {user.name}
      </span>
      <SignOutButton />
    </div>
  );
}
