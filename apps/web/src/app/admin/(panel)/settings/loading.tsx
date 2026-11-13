import {
  PageHeadingSkeleton,
  SettingsSkeleton,
} from "@/components/admin/admin-skeletons";

/** Navigation stage: the heading arrives first, then the settings form. */
export default function SettingsLoading() {
  return (
    <div className="pb-10">
      <p className="sr-only" role="status">
        Loading settings
      </p>
      <PageHeadingSkeleton />
      <SettingsSkeleton />
    </div>
  );
}
