import type { AdminStats } from "@qqdraw/shared";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AdminHeader } from "@/components/admin/admin-header";
import { AdminSidebar } from "@/components/admin/admin-sidebar";
import { cachedAdminStats } from "@/lib/admin-data";
import { currentAdmin } from "@/lib/admin-session";
import { ApiError } from "@/lib/api";

// Every section inherits the gate's "not a search result" rule.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * The signed-in shell: top bar, a section rail and the page.
 *
 * The gate lives here as well as at `/admin`, because a section URL is a URL —
 * opening `/admin/accounts` while signed out must land on the sign-in wall, not
 * on an empty table. Reads happen inside the Suspense boundary so the static
 * shell paints first.
 */
async function Panel({ children }: { children: React.ReactNode }) {
  const { admin } = await currentAdmin();
  if (!admin) redirect("/admin");

  let statistics: AdminStats;
  try {
    statistics = await cachedAdminStats();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/admin");
    throw error;
  }

  return (
    <div className="flex flex-1 flex-col gap-6 py-6 lg:grid lg:grid-cols-[196px_minmax(0,1fr)] lg:items-start lg:gap-10 lg:py-8">
      <AdminSidebar statistics={statistics} />
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="flex flex-1 gap-10 py-8" aria-hidden="true">
      <aside className="hidden w-[196px] shrink-0 lg:block">
        <div className="h-3 w-16 rounded-card bg-surface-subtle" />
        <div className="mt-3 space-y-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-8 rounded-control bg-surface-subtle" />
          ))}
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="h-6 w-44 rounded-card bg-surface-active" />
        <div className="mt-3 h-4 w-72 rounded-card bg-surface-subtle" />
      </div>
    </div>
  );
}

export default function AdminPanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="grid-surface min-h-dvh bg-canvas">
      <div className="mx-auto flex min-h-dvh w-full max-w-7xl flex-col px-5 pb-10 sm:px-8">
        <AdminHeader />
        <Suspense fallback={<PanelSkeleton />}>
          <Panel>{children}</Panel>
        </Suspense>
        <footer className="mt-auto border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
          Deleting an account takes its boards, files and sessions with it.
          Deleting a board disconnects everyone inside it.
        </footer>
      </div>
    </div>
  );
}
