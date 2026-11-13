import { cache } from "react";
import type { AdminMeResponse } from "@qqdraw/shared";
import { serverApi } from "./server-api";

/**
 * Who is signed in as an administrator, read once per request.
 *
 * The header and the page body both need it, and React's `cache` dedupes them
 * into one call. Like `currentSession`, it is a dynamic read (the session is in
 * a cookie), so every caller sits inside a Suspense boundary under
 * `cacheComponents`.
 */
export const currentAdmin = cache(async (): Promise<AdminMeResponse> => {
  const api = await serverApi();
  return api.adminMe();
});
