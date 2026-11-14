"use server";

import type { BoardMeta } from "@qqdraw/shared";
import { isBoardVisibility } from "@qqdraw/shared";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError } from "@/lib/api";
import { serverApi } from "@/lib/server-api";

export async function createBoardAction(formData: FormData): Promise<void> {
  // An unnamed board is a board. Send no title at all rather than an empty
  // string, so the API applies its "Untitled board" default.
  const title = String(formData.get("title") ?? "").trim();
  // The API defaults to private when this is omitted, which is the same answer
  // the form's own default gives. Only a value the API understands is sent.
  const requested = formData.get("visibility");
  const visibility = isBoardVisibility(requested) ? requested : undefined;
  const api = await serverApi();

  let board: BoardMeta;
  try {
    board = await api.createBoard(
      title.length > 0 ? title : undefined,
      visibility,
    );
  } catch (error) {
    // The form is only rendered for a signed-in user, so a 401 means the session
    // expired between the render and the submit. Send them to sign in rather
    // than to an error page.
    if (error instanceof ApiError && error.status === 401) redirect("/boards");
    throw error;
  }

  revalidatePath("/boards");
  redirect(`/b/${board.id}`);
}

/**
 * Redeems an invitation for the signed-in account.
 *
 * The redirect has to happen outside the `try`: `redirect` signals by throwing,
 * and a `catch` around it would swallow the navigation. So the call records an
 * outcome and the redirect is chosen afterwards.
 */
export async function acceptInviteAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "");
  if (token.length === 0) redirect("/boards");

  const api = await serverApi();
  let boardId: string | null = null;
  let failure = "accept";

  try {
    boardId = (await api.acceptInvite(token)).boardId;
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) failure = "signin";
      else if (error.status === 404) failure = "invalid";
      else if (error.status === 403) failure = "account";
    }
  }

  if (boardId) {
    revalidatePath("/boards");
    redirect(`/b/${boardId}`);
  }

  redirect(`/invite/${encodeURIComponent(token)}?error=${failure}`);
}

export async function deleteBoardAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  if (id.length === 0) return;

  const api = await serverApi();

  try {
    // The API deletes only the caller's own boards; anything else is a 403 and
    // surfaces as the error boundary rather than a silent no-op.
    await api.deleteBoard(id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/boards");
    throw error;
  }

  revalidatePath("/boards");
}
