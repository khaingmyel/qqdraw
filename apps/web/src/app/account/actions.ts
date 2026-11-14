"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ApiError } from "@/lib/api";
import { SESSION_COOKIE } from "@/lib/session";
import { serverApi } from "@/lib/server-api";

/**
 * The two ways out of an account.
 *
 * Both clear the cookie locally as well as asking the API to revoke: the API's
 * `Set-Cookie` came back to a server-side `fetch`, so it never reaches the
 * browser. Leaving it would let the tab keep presenting a session that no longer
 * exists — harmless, but it looks like a sign-out that did not work.
 */
export async function signOutEverywhereAction(): Promise<void> {
  const api = await serverApi();

  try {
    await api.signOutEverywhere();
  } catch (error) {
    // An expired session is already the outcome the caller wanted.
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  }

  (await cookies()).delete(SESSION_COOKIE);
  redirect("/");
}

export async function deleteAccountAction(formData: FormData): Promise<void> {
  const confirm = String(formData.get("confirm") ?? "")
    .trim()
    .toLowerCase();

  // The form disables the button until this matches; the check is here so a
  // hand-made request cannot delete an account with one stray call.
  if (confirm !== "delete") redirect("/account");

  const api = await serverApi();

  try {
    await api.deleteAccount();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/boards");
    throw error;
  }

  (await cookies()).delete(SESSION_COOKIE);
  redirect("/");
}
