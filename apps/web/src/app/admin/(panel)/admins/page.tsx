import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AdminsTable } from "@/components/admin/admins-table";
import { AdminsSkeleton } from "@/components/admin/admin-skeletons";
import { PageHeading } from "@/components/admin/page-heading";
import { currentAdmin } from "@/lib/admin-session";
import { type AdminSearchParams, single } from "@/lib/admin-params";
import { serverApi } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "Administrators — Platform admin",
};

async function AdminsData({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  const params = await searchParams;
  const error = single(params.adminError);

  const api = await serverApi();
  const [{ admin }, admins] = await Promise.all([
    currentAdmin(),
    api.listAdmins(),
  ]);

  // The panel layout already gates this; the guard keeps the page honest if it
  // is ever rendered on its own.
  if (!admin) redirect("/admin");

  return (
    <AdminsTable
      admins={admins}
      currentAdminId={admin.id}
      error={error || null}
    />
  );
}

export default function AdminsPage({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  return (
    <div className="pb-10">
      <PageHeading
        eyebrow="Platform / access"
        title="Administrators"
        description="Who may open this dashboard. Administrator sessions are separate from board accounts, and the last administrator can never be removed."
      />
      <Suspense fallback={<AdminsSkeleton />}>
        <AdminsData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
