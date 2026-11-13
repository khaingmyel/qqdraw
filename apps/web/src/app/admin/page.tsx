import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AdminHeader } from "@/components/admin/admin-header";
import { AdminSignInSkeleton } from "@/components/admin/admin-skeletons";
import { AdminSignIn } from "@/components/admin/admin-sign-in";
import { currentAdmin } from "@/lib/admin-session";

export const metadata: Metadata = {
  title: "Platform admin — qqdraw",
  // An operator surface is not a search result.
  robots: { index: false, follow: false },
};

/**
 * The administrator door.
 *
 * Signed out this is the wall. Signed in it is a redirect into the panel, so
 * `/admin` never renders a dashboard that the sidebar also renders — one entry
 * point, one meaning.
 */
async function AdminGate() {
  const { admin, available } = await currentAdmin();
  if (admin) redirect("/admin/overview");
  return <AdminSignIn available={available} />;
}

export default function AdminPage() {
  return (
    <div className="grid-surface min-h-dvh bg-canvas">
      <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 pb-10 sm:px-8">
        <AdminHeader />
        <Suspense fallback={<AdminSignInSkeleton />}>
          <AdminGate />
        </Suspense>
      </div>
    </div>
  );
}
