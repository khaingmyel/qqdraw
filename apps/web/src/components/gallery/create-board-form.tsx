"use client";

import { useFormStatus } from "react-dom";
import { createBoardAction } from "@/app/actions";

function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="h-8 shrink-0 rounded-control bg-ink px-4 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
    >
      {pending ? "Creating…" : "New board"}
    </button>
  );
}

/**
 * Two choices, and the safe one is already ticked.
 *
 * Visibility is asked here rather than after the board opens because "who can
 * see this" is the decision that is hard to undo: a link that went out while the
 * board was public cannot be recalled by making it private later.
 */
function VisibilityChoice({
  value,
  label,
}: {
  value: "private" | "public";
  label: string;
}) {
  return (
    <label className="cursor-pointer">
      <input
        type="radio"
        name="visibility"
        value={value}
        defaultChecked={value === "private"}
        className="peer sr-only"
      />
      <span className="inline-flex h-7 items-center rounded-[4px] px-2.5 text-[11px] font-medium text-secondary transition-colors peer-checked:bg-ink peer-checked:text-surface peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink">
        {label}
      </span>
    </label>
  );
}

export function CreateBoardForm() {
  return (
    <form
      action={createBoardAction}
      className="mt-8 rounded-control border border-line bg-surface p-1.5 shadow-card"
    >
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
        <label htmlFor="board-title" className="sr-only">
          Board name
        </label>
        <input
          id="board-title"
          name="title"
          placeholder="Name your board — “Studio wall”, “Spring palette”…"
          maxLength={120}
          className="h-8 min-w-0 flex-1 rounded-control bg-transparent px-2.5 text-sm outline-none placeholder:text-muted focus-visible:bg-surface-subtle"
        />

        <fieldset className="flex shrink-0 items-center gap-0.5 rounded-control border border-line p-0.5">
          <legend className="sr-only">Who can open this board</legend>
          <VisibilityChoice value="private" label="Private" />
          <VisibilityChoice value="public" label="Public" />
        </fieldset>

        <SubmitButton />
      </div>

      <p className="px-2.5 pt-1.5 pb-1 text-[11px] leading-relaxed text-secondary">
        Private boards open only for you and the people you invite. A public
        board opens for anyone with the link, no account needed.
      </p>
    </form>
  );
}
