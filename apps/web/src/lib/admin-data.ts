import { cache } from "react";
import type { AdminStats } from "@qqdraw/shared";
import { serverApi } from "./server-api";

/**
 * The overview counts, read once per request.
 *
 * The panel layout (sidebar badges) and the overview page both need them, and
 * React's `cache` dedupes the two into one set of queries. Still a dynamic read,
 * so it lives behind the layout's Suspense boundary.
 */
export const cachedAdminStats = cache(async (): Promise<AdminStats> => {
  const api = await serverApi();
  return api.adminStats();
});
