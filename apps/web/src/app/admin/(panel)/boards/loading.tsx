import {
  BoardsSkeleton,
  PageHeadingSkeleton,
} from "@/components/admin/admin-skeletons";

/** Navigation stage: the heading arrives first, then the paged board table. */
export default function BoardsLoading() {
  return (
    <div className="pb-10">
      <p className="sr-only" role="status">
        Loading boards
      </p>
      <PageHeadingSkeleton />
      <BoardsSkeleton />
    </div>
  );
}
