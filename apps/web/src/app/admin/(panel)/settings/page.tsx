import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsSkeleton } from "@/components/admin/admin-skeletons";
import { PageHeading } from "@/components/admin/page-heading";
import { SettingsPanel } from "@/components/admin/settings-panel";
import { serverApi } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "Settings — Platform admin",
};

async function SettingsData() {
  const api = await serverApi();
  const { settings, whitelist, agentAsksPerHourDefault } =
    await api.adminSettings();
  return (
    <SettingsPanel
      settings={settings}
      whitelist={whitelist}
      agentAsksPerHourDefault={agentAsksPerHourDefault}
    />
  );
}

export default function SettingsPage() {
  return (
    <div className="pb-10">
      <PageHeading
        eyebrow="Platform / settings"
        title="Settings"
        description="Platform-wide switches. Every change is stored in Postgres and applied to the next request — the sidebar, the board and the realtime handler all read the same rows."
      />
      <Suspense fallback={<SettingsSkeleton />}>
        <SettingsData />
      </Suspense>
    </div>
  );
}
