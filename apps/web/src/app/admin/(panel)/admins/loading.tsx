import {
  AdminsSkeleton,
  PageHeadingSkeleton,
} from "@/components/admin/admin-skeletons";

/** Navigation stage: the heading arrives first, then the administrators. */
export default function AdminsLoading() {
  return (
    <div className="pb-10">
      <p className="sr-only" role="status">
        Loading administrators
      </p>
      <PageHeadingSkeleton />
      <AdminsSkeleton />
    </div>
  );
}
