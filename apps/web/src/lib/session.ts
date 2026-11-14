import { cache } from "react";
import type { MeResponse } from "@qqdraw/shared";
import { serverApi } from "./server-api";

/**
 * The API's session cookie. Same name as `apps/server/src/auth/session.ts`.
 * Server Actions clear it locally, because the browser never sees the cookie
 * header the API sends back to a server-side fetch.
 */
export const SESSION_COOKIE = "qqdraw_session";

/**
 * Who is signed in, read once per request.
 *
 * Both the header (account menu) and the page body need it, and React's `cache`
 * dedupes the two into a single API call. It is still a dynamic read — the
 * session is in a cookie — so every caller must sit inside a Suspense boundary
 * (`cacheComponents` is on).
 */
export const currentSession = cache(async (): Promise<MeResponse> => {
  const api = await serverApi();
  return api.me();
});
