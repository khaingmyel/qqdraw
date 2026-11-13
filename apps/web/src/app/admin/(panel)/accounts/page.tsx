import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AccountsSkeleton } from "@/components/admin/admin-skeletons";
import { PageHeading } from "@/components/admin/page-heading";
import { UsersTable } from "@/components/admin/users-table";
import { adminListHref } from "@/lib/admin-href";
import { type AdminSearchParams, positiveInt, single } from "@/lib/admin-params";
import { serverApi } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "Accounts — Platform admin",
};

const PAGE_SIZE = 25;

/**
 * Accounts, paged in SQL. A page beyond the end (a stale link, or the last row
 * on the last page just deleted) redirects to the last real page rather than
 * showing an empty table that looks like a filter failure.
 */
async function AccountsData({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  const params = await searchParams;
  const query = single(params.q).trim();
  const requestedPage = positiveInt(single(params.page)) ?? 1;

  const api = await serverApi();
  const result = await api.listAdminUsers({
    query,
    page: requestedPage,
    pageSize: PAGE_SIZE,
  });

  const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
  if (requestedPage > lastPage) {
    redirect(adminListHref("/admin/accounts", { q: query || undefined }, lastPage));
  }

  return <UsersTable result={result} query={query} />;
}

export default function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  return (
    <div className="pb-10">
      <PageHeading
        eyebrow="Platform / accounts"
        title="Accounts"
        description="Everyone who has signed in, newest first, with the boards each account owns. Deleting an account cascades its boards, files and sessions."
      />
      <Suspense fallback={<AccountsSkeleton />}>
        <AccountsData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
