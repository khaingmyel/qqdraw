"use server";

import type { BoardMeta } from "@qqdraw/shared";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError } from "@/lib/api";
import { serverApi } from "@/lib/server-api";

export async function createBoardAction(formData: FormData): Promise<void> {
  // An unnamed board is a board. Send no title at all rather than an empty
  // string, so the API applies its "Untitled board" default.
  const title = String(formData.get("title") ?? "").trim();
  const api = await serverApi();

  let board: BoardMeta;
  try {
    board = await api.createBoard(title.length > 0 ? title : undefined);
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
