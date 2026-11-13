"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError } from "@/lib/api";
import { serverApi } from "@/lib/server-api";

/**
 * Server Actions for the dashboard's form posts.
 *
 * They forward the request cookie through `serverApi()` — the same mechanism the
 * gallery uses — so an action is authenticated by the admin session and nothing
 * else. A 401 means the session expired between the render and the submit, so
 * the action sends the browser back to `/admin`, which now renders the sign-in.
 */

async function adminApi() {
  const api = await serverApi();
  const { admin } = await api.adminMe();
  if (!admin) redirect("/admin");
  return api;
}

/**
 * One layout revalidation refreshes the sidebar counts and every section page.
 * The list pages are dynamic, so the action's own response re-renders the one
 * that submitted; this is what keeps the badges in step.
 */
function revalidateDashboard(): void {
  revalidatePath("/admin", "layout");
}

export async function deleteUserAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  if (id === "") return;

  const api = await adminApi();
  try {
    await api.deleteAdminUser(id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/admin");
    throw error;
  }

  revalidateDashboard();
}

export async function deleteBoardAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  if (id === "") return;

  const api = await adminApi();
  try {
    await api.deleteAdminBoard(id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/admin");
    throw error;
  }

  revalidateDashboard();
}

export async function setBoardVisibilityAction(
  formData: FormData,
): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const visibility = String(formData.get("visibility") ?? "");
  if (id === "" || (visibility !== "public" && visibility !== "private")) {
    return;
  }

  const api = await adminApi();
  try {
    await api.setAdminBoardVisibility(id, visibility);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/admin");
    throw error;
  }

  revalidateDashboard();
}

export async function removeAdminAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  if (id === "") return;

  const api = await adminApi();
  try {
    await api.deleteAdmin(id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/admin");
    // The API refuses removing yourself or the last administrator; surface that
    // on the section rather than as an error boundary.
    if (error instanceof ApiError && error.status === 400) {
      redirect(`/admin/admins?adminError=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }

  revalidateDashboard();
}
