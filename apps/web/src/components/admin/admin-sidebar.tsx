"use client";

import type { AdminStats } from "@qqdraw/shared";
import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * The panel's section rail.
 *
 * A vertical hairline column on desktop, a horizontal scroll strip on small
 * screens. Active state is `surfaceActive` + ink, the same "selected control"
 * language as the canvas toolbar — no accent hue. Counts are the database's
 * totals, right-aligned and tabular so they read as instrumentation rather than
 * badges.
 */

type Section = {
  href: string;
  label: string;
  count?: "users" | "boards" | "admins";
};

const SECTIONS: Section[] = [
  { href: "/admin/overview", label: "Overview" },
  { href: "/admin/analytics", label: "Analytics" },
  { href: "/admin/accounts", label: "Accounts", count: "users" },
  { href: "/admin/boards", label: "Boards", count: "boards" },
  { href: "/admin/admins", label: "Administrators", count: "admins" },
  { href: "/admin/settings", label: "Settings" },
];

export function AdminSidebar({ statistics }: { statistics: AdminStats }) {
  const pathname = usePathname();

  return (
    <aside className="border-b border-line pb-3 lg:sticky lg:top-8 lg:self-start lg:border-r lg:border-b-0 lg:pr-5 lg:pb-0">
      <p className="mb-2 hidden font-mono text-[10px] tracking-[0.08em] text-muted uppercase lg:block">
        Sections
      </p>

      <nav
        aria-label="Administration sections"
        className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible"
      >
        {SECTIONS.map((section) => {
          const active = pathname === section.href;
          const count = section.count ? statistics[section.count] : null;

          return (
            <Link
              key={section.href}
              href={section.href}
              aria-current={active ? "page" : undefined}
              className={`flex h-8 shrink-0 items-center justify-between gap-3 rounded-control px-2.5 text-[13px] whitespace-nowrap transition-colors ${
                active
                  ? "bg-surface-active text-ink"
                  : "text-secondary hover:bg-surface-active hover:text-ink"
              }`}
            >
              <span>{section.label}</span>
              {count !== null ? (
                <span className="font-mono text-[10px] tabular-nums text-muted">
                  {count.toLocaleString("en-US")}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      <div className="mt-6 hidden border-t border-line pt-3 lg:block">
        <Link
          href="/boards"
          className="flex h-7 items-center rounded-control px-2.5 text-[11px] text-muted transition-colors hover:bg-surface-active hover:text-ink"
        >
          Back to qqdraw
        </Link>
      </div>
    </aside>
  );
}
