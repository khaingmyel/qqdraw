"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { serverApi } from "@/lib/api";

export async function createBoardAction(formData: FormData): Promise<void> {
  // An unnamed board is a board. Send no title at all rather than an empty
  // string, so the API applies its "Untitled board" default.
  const title = String(formData.get("title") ?? "").trim();
  const board = await serverApi.createBoard(title.length > 0 ? title : undefined);

  revalidatePath("/");
  redirect(`/b/${board.id}`);
}

export async function deleteBoardAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  if (id.length === 0) return;

  await serverApi.deleteBoard(id);
  revalidatePath("/");
}
