import type { Metadata } from "next";
import { Suspense } from "react";
import { AnalyticsSkeleton } from "@/components/admin/admin-skeletons";
import { AnalyticsView } from "@/components/admin/analytics-view";
import { PageHeading } from "@/components/admin/page-heading";
import { type AdminSearchParams, single } from "@/lib/admin-params";
import { serverApi } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "Analytics — Platform admin",
};

async function AnalyticsData({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  const params = await searchParams;

  // The API owns normalisation (defaults, swapping a reversed range, the cap),
  // so the page passes whatever the URL has and renders what came back.
  const from = single(params.from).trim();
  const to = single(params.to).trim();

  const api = await serverApi();
  const analytics = await api.adminAnalytics({
    from: from || undefined,
    to: to || undefined,
  });

  return <AnalyticsView analytics={analytics} />;
}

export default function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  return (
    <div className="pb-10">
      <PageHeading
        eyebrow="Platform / analytics"
        title="Analytics"
        description="How much happened in the range, when it happened, and what the work looks like now. Every figure is derived from the rows the product already writes — accounts, boards, sessions, memberships, invitations and files — with days in UTC."
      />
      <Suspense fallback={<AnalyticsSkeleton />}>
        <AnalyticsData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
