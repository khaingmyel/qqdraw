import Link from "next/link";
import { Suspense } from "react";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { currentAdmin } from "@/lib/admin-session";
import { AdminSignOutButton } from "./admin-sign-out-button";

/**
 * The top bar shared by the sign-in wall and the panel. 40px, one hairline, the
 * same breadcrumb as the gallery — an administrator is never in doubt about
 * which product they are looking at. The account and sign-out are dynamic, so
 * they stream inside their own boundary and the bar itself stays static.
 */

async function Account() {
  const { admin } = await currentAdmin();
  if (!admin) return null;

  return (
    <div className="flex items-center gap-3">
      <span className="hidden font-mono text-[11px] text-secondary sm:inline">
        @{admin.username}
      </span>
      <AdminSignOutButton />
    </div>
  );
}

export function AdminHeader() {
  return (
    <header className="flex h-10 items-center justify-between border-b border-line">
      <div className="flex items-center gap-2 text-xs text-secondary">
        <Link
          href="/"
          className="grid size-4 place-items-center rounded-card bg-ink text-[10px] font-medium text-surface"
          aria-label="qqdraw home"
        >
          Q
        </Link>
        <Link href="/" className="transition-colors hover:text-ink">
          qqdraw
        </Link>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-muted"
          aria-hidden="true"
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
        <Link
          href="/admin"
          className="font-medium text-ink transition-colors hover:text-ink"
        >
          Platform
        </Link>
      </div>

      <div className="flex items-center gap-3">
        <Suspense fallback={null}>
          <Account />
        </Suspense>
        <ThemeToggle />
      </div>
    </header>
  );
}
