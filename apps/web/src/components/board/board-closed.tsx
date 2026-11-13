"use client";

import Link from "next/link";

/**
 * The other end of the door: this tab may not be on the board any more.
 *
 * A fatal close is not a network blip — the client stops retrying, so the tab is
 * detached while the canvas and the roster behind it still look like the board.
 * Saying so plainly, over the same veil the waiting panel uses, is the difference
 * between "removed" and "still here, inexplicably not updating"; the fact that
 * this is a room and not a document has to be legible.
 */
type Copy = {
  label: string;
  title: string;
  detail: string;
  /** A removed tab can ask again; a board that is gone has nothing to ask. */
  retry: boolean;
};

function copyFor(code: number | null, denied: boolean): Copy {
  switch (code) {
    case 4409:
      return {
        label: "Removed",
        title: "You were removed from this session",
        detail:
          "The owner disconnected this tab. Reloading asks to join again — this is not a block on your account.",
        retry: true,
      };
    case 4403:
      return denied
        ? {
            label: "At the door",
            title: "The host did not let you in",
            detail:
              "A guest needs the owner to open a public board. Reloading sends the request again.",
            retry: true,
          }
        : {
            label: "Access",
            title: "You no longer have access to this board",
            detail:
              "It was made private, or it is owned by an account that has not invited you.",
            retry: true,
          };
    case 4404:
      return {
        label: "Gone",
        title: "This board no longer exists",
        detail: "It was deleted, or this link was never a board.",
        retry: false,
      };
    default:
      return {
        label: "Closed",
        title: "The connection ended",
        detail: "The board stopped answering, and this tab is not retrying.",
        retry: true,
      };
  }
}

export function BoardClosed({
  code,
  denied,
}: {
  /** The close code the server sent, which is what decides the wording. */
  code: number | null;
  /** This tab was a guest, and the owner said no rather than the board closing. */
  denied: boolean;
}) {
  const copy = copyFor(code, denied);

  return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-glass p-6 backdrop-blur-md">
      <div className="w-[340px] rounded-panel border border-line bg-surface p-4 shadow-floating">
        <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
          {copy.label}
        </p>

        <p className="mt-1.5 text-[13px] font-medium text-ink">{copy.title}</p>
        <p className="mt-1 text-[11px] leading-relaxed text-secondary">
          {copy.detail}
        </p>

        <div className="mt-3 flex items-center gap-1.5 border-t border-line pt-3">
          {copy.retry ? (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-7 rounded-control bg-ink px-2.5 text-[11px] font-medium text-surface transition-opacity hover:opacity-90"
            >
              Reload
            </button>
          ) : null}
          <Link
            href="/boards"
            className="inline-flex h-7 items-center rounded-control border border-line px-2.5 text-[11px] font-medium text-secondary transition-colors hover:bg-surface-active hover:text-ink"
          >
            All boards
          </Link>
        </div>
      </div>
    </div>
  );
}
