import {
  OverviewSkeleton,
  PageHeadingSkeleton,
} from "@/components/admin/admin-skeletons";

/** Navigation stage: the heading arrives first, then the measurements and lists. */
export default function OverviewLoading() {
  return (
    <div className="pb-10">
      <p className="sr-only" role="status">
        Loading the overview
      </p>
      <PageHeadingSkeleton />
      <OverviewSkeleton />
    </div>
  );
}
