"use client";

import { useState } from "react";

/**
 * The door: a guest has asked to join a public board and is waiting on the host.
 *
 * The socket is open and the request is live, so this is not an error state and
 * not a loading spinner — it has to say who is asking and under what name,
 * because that name is what the host reads before answering. Renaming here is
 * the same action as renaming once inside: the connection re-handshakes and the
 * request carries the new name.
 */
export function JoinWaiting({
  host,
  name,
  onRename,
}: {
  /** The owner's display name, when the board has one. */
  host: string | null;
  /** The name this tab asked with — the name the host will see. */
  name: string;
  onRename: (name: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(name);

  const trimmed = draft.trim();
  const canSave = trimmed.length > 0 && trimmed !== name;

  return (
    // The canvas is behind this, and it is not the guest's canvas yet — the
    // frosted veil is the same material the floating chrome uses, at full size.
    <div className="absolute inset-0 z-20 grid place-items-center bg-glass p-6 backdrop-blur-md">
      <div className="w-[320px] rounded-panel border border-line bg-surface p-4 shadow-floating">
        <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
          Knocking
        </p>

        <p className="mt-1.5 text-[13px] font-medium text-ink">Asking to join</p>
        <p className="mt-1 text-[11px] leading-relaxed text-secondary">
          {host ? `${host} has to let you in.` : "The host has to let you in."}{" "}
          The board opens the moment they answer.
        </p>

        <div className="mt-3 border-t border-line pt-3">
          <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
            Joining as
          </p>

          {renaming ? (
            <form
              className="mt-1.5 flex items-center gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canSave) return;
                onRename(trimmed);
                setRenaming(false);
              }}
            >
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setRenaming(false);
                }}
                autoFocus
                maxLength={48}
                aria-label="The name you will join with"
                className="h-7 min-w-0 flex-1 rounded-control border border-line bg-surface px-2 text-[13px] text-ink outline-none focus-visible:border-line-strong"
              />
              <button
                type="submit"
                disabled={!canSave}
                className="h-7 rounded-control border border-line px-2 text-[11px] font-medium text-secondary transition-colors hover:border-line-strong hover:text-ink disabled:opacity-50"
              >
                Save
              </button>
            </form>
          ) : (
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="truncate text-[13px] font-medium text-ink">
                {name}
              </span>
              <button
                type="button"
                onClick={() => {
                  setDraft(name);
                  setRenaming(true);
                }}
                className="h-7 shrink-0 rounded-control border border-line px-2 text-[11px] font-medium text-secondary transition-colors hover:border-line-strong hover:text-ink"
              >
                Change
              </button>
            </div>
          )}

          <p className="mt-2 font-mono text-[10px] text-muted">
            the host sees this name · keep this tab open
          </p>
        </div>
      </div>
    </div>
  );
}
