"use client";

import type { BoardMember } from "@qqdraw/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, clientApi } from "@/lib/api";

function PeopleGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5" />
      <path d="M16 5.6a3 3 0 0 1 0 5.6M17.5 14.4c2 .7 3.4 2.3 3.4 4.6" />
    </svg>
  );
}

/**
 * Who is allowed on a private board, and the way to add them.
 *
 * Owner-only, because the member list *is* the access rule. An invitation is a
 * membership row and a row needs an account, so the invitee must have signed in
 * once; the emailed invite that removes that precondition is the next step on
 * this seam, not a different model.
 */
export function MembersPanel({ boardId }: { boardId: string }) {
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      setMembers(await clientApi.listBoardMembers(boardId));
    } catch {
      setMembers([]);
      setError("Could not load the members.");
    }
  }, [boardId]);

  useEffect(() => {
    if (!open) return;

    inputRef.current?.focus();

    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const address = email.trim();
    if (address.length === 0 || pending) return;

    setPending(true);
    setError(null);

    try {
      const member = await clientApi.inviteBoardMember(boardId, address);
      setMembers((current) => {
        const list = current ?? [];
        return list.some((entry) => entry.userId === member.userId)
          ? list
          : [...list, member];
      });
      setEmail("");
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) {
        setError(
          "No account with that email yet. They need to sign in once, then you can add them.",
        );
      } else if (caught instanceof ApiError && caught.status === 403) {
        setError("Only the owner can invite people.");
      } else {
        setError("That invitation did not go through.");
      }
    } finally {
      setPending(false);
    }
  }

  async function remove(userId: string) {
    setError(null);
    try {
      await clientApi.removeBoardMember(boardId, userId);
      setMembers((current) =>
        (current ?? []).filter((entry) => entry.userId !== userId),
      );
    } catch {
      setError("Could not remove them.");
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }

          // Fetching belongs to opening, not to an effect: the list is only
          // wanted after a click, and loading it in an effect means setting
          // state on mount for a panel nobody opened.
          setError(null);
          setOpen(true);
          void load();
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Board members"
        className="inline-flex h-7 items-center gap-1.5 rounded-control border border-line px-2.5 text-xs font-medium transition-colors hover:bg-surface-active"
      >
        <PeopleGlyph />
        <span className="hidden sm:inline">Members</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Board members"
          className="absolute top-9 right-0 z-30 w-[280px] rounded-panel border border-line bg-surface p-3 shadow-floating"
        >
          <p className="text-[11px] font-medium tracking-[0.08em] text-muted uppercase">
            Members
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-secondary">
            Only these accounts can open this board. The owner always has
            access.
          </p>

          <ul className="mt-3 max-h-44 space-y-1.5 overflow-y-auto">
            {members === null ? (
              <li className="font-mono text-[11px] text-muted">Loading…</li>
            ) : members.length === 0 ? (
              <li className="font-mono text-[11px] text-muted">
                No one invited yet
              </li>
            ) : (
              members.map((member) => (
                <li
                  key={member.userId}
                  className="flex items-center justify-between gap-2 rounded-control border border-line bg-surface-subtle px-2 py-1.5"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-medium">
                      {member.name}
                    </span>
                    <span className="block truncate font-mono text-[10px] text-muted">
                      {member.email}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void remove(member.userId)}
                    aria-label={`Remove ${member.name}`}
                    title="Remove from this board"
                    className="grid size-5 shrink-0 place-items-center rounded-control text-muted transition-colors hover:bg-surface-active hover:text-ink"
                  >
                    <svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
                      <path
                        d="M2.5 2.5l7 7m0-7l-7 7"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </li>
              ))
            )}
          </ul>

          <form onSubmit={invite} className="mt-3 flex gap-1.5">
            <label htmlFor="invite-email" className="sr-only">
              Email of the person to invite
            </label>
            <input
              id="invite-email"
              ref={inputRef}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="teammate@studio.com"
              autoComplete="off"
              spellCheck={false}
              className="h-7 min-w-0 flex-1 rounded-control border border-line bg-surface-subtle px-2 text-xs outline-none focus-visible:border-line-strong"
            />
            <button
              type="submit"
              disabled={pending || email.trim().length === 0}
              className="h-7 shrink-0 rounded-control bg-ink px-2.5 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "Adding…" : "Add"}
            </button>
          </form>

          {error ? (
            <p
              role="status"
              className="mt-2 text-[11px] leading-relaxed text-secondary"
            >
              {error}
            </p>
          ) : (
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              They need to have signed in once. Send them the board link
              yourself.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
