import { cookies } from "next/headers";
import { createClient, serverBase } from "./api";

/**
 * The API client for Server Components and Server Actions.
 *
 * `fetch` on the server has no cookie jar, so the caller's `cookie` header is
 * forwarded by hand. Without this, every server-rendered request would arrive at
 * the API as a signed-out visitor — which looks like "the gallery is always
 * empty", not like an auth bug.
 *
 * Async because reading cookies is, under `cacheComponents`.
 */
export async function serverApi() {
  const cookie = (await cookies()).toString();
  return createClient(serverBase, cookie ? { cookie } : undefined);
}
