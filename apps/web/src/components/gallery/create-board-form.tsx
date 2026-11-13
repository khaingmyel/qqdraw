"use client";

import { useFormStatus } from "react-dom";
import { createBoardAction } from "@/app/actions";

function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-xl bg-ink px-5 py-3 text-sm font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
    >
      {pending ? "Creating…" : "New board"}
    </button>
  );
}

export function CreateBoardForm() {
  return (
    <form
      action={createBoardAction}
      className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-2 shadow-sm shadow-ink/5 sm:flex-row sm:items-center"
    >
      <label htmlFor="board-title" className="sr-only">
        Board name
      </label>
      <input
        id="board-title"
        name="title"
        placeholder="Name your board — “Studio wall”, “Spring palette”…"
        maxLength={120}
        className="min-w-0 flex-1 rounded-xl bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-muted/70 focus-visible:ring-2 focus-visible:ring-ink/10"
      />
      <SubmitButton />
    </form>
  );
}
