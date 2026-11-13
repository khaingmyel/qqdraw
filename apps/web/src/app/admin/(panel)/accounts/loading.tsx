import {
  AccountsSkeleton,
  PageHeadingSkeleton,
} from "@/components/admin/admin-skeletons";

/** Navigation stage: the heading arrives first, then the paged account table. */
export default function AccountsLoading() {
  return (
    <div className="pb-10">
      <p className="sr-only" role="status">
        Loading accounts
      </p>
      <PageHeadingSkeleton />
      <AccountsSkeleton />
    </div>
  );
}
