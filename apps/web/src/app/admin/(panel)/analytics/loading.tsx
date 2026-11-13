import {
  AnalyticsSkeleton,
  PageHeadingSkeleton,
} from "@/components/admin/admin-skeletons";

/** Navigation stage: the heading arrives first, then the analytics surface. */
export default function AnalyticsLoading() {
  return (
    <div className="pb-10">
      <p className="sr-only" role="status">
        Loading analytics
      </p>
      <PageHeadingSkeleton />
      <AnalyticsSkeleton />
    </div>
  );
}
