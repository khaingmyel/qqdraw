"use client";

import { initialsFor, presenceColorForId, type Peer } from "@qqdraw/shared";
import { useEffect, useRef, useState } from "react";
import type { Identity } from "@/lib/identity";

const MAX_VISIBLE_PEERS = 4;

/**
 * Collaborator colours are content, not chrome — they map an avatar to a remote
 * cursor. The fill is the same pastel the canvas uses for that user's cursor,
 * so the chip and the cursor read as the same person
 * (docs/design-system.md §6).
 */
export function avatarStyle(id: string) {
  const { background, stroke } = presenceColorForId(id);
  return {
    backgroundColor: background,
    color: stroke,
    borderColor: `${stroke}59`,
  } as const;
}

function Avatar({
  id,
  name,
  className = "",
}: {
  id: string;
  name: string;
  className?: string;
}) {
  return (
    <span
      title={name}
      className={`grid size-7 place-items-center rounded-full ${className}`}
      aria-label={name}
    >
      {/* `presence-avatar` carries the identity colour and is the element the
          dark-theme inversion filter applies to (see globals.css). */}
      <span
        aria-hidden="true"
        className="presence-avatar grid size-full place-items-center rounded-full border text-[10px] font-semibold tracking-wide uppercase"
        style={avatarStyle(id)}
      >
        {initialsFor(name)}
      </span>
    </span>
  );
}

export function PresenceBar({
  peers,
  self,
  onRenameSelf,
  followingUserId,
  onFollowUser,
}: {
  peers: Peer[];
  self: Identity | null;
  onRenameSelf: (name: string) => void;
  /** Person whose viewport we are mirroring, if any. */
  followingUserId: string | null;
  onFollowUser: (userId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const others = self
    ? peers.filter((peer) => peer.userId !== self.userId)
    : peers;
  const overflow = Math.max(0, others.length - MAX_VISIBLE_PEERS);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  return (
    <div className="relative flex items-center gap-2">
      <div className="flex items-center -space-x-1.5">
        {self ? (
          <button
            type="button"
            onClick={() => {
              setDraft(self.name);
              setEditing((value) => !value);
            }}
            className="relative z-10 rounded-full outline-offset-2"
            aria-label="Edit your display name"
            aria-expanded={editing}
          >
            <Avatar id={self.userId} name={self.name} className="ring-2 ring-surface" />
          </button>
        ) : null}

        {others.slice(0, MAX_VISIBLE_PEERS).map((peer) => {
          const isFollowed = peer.userId === followingUserId;
          return (
            <button
              key={peer.userId}
              type="button"
              onClick={() => onFollowUser(peer.userId)}
              // Following is a view of someone else's screen, so the chip that
              // starts it says so on hover, and the ring says it while it is on.
              title={
                isFollowed ? `Stop following ${peer.name}` : `Follow ${peer.name}`
              }
              aria-pressed={isFollowed}
              aria-label={
                isFollowed ? `Stop following ${peer.name}` : `Follow ${peer.name}`
              }
              className={`rounded-full outline-offset-2 transition-shadow ${
                isFollowed ? "ring-2 ring-ink" : "hover:ring-2 hover:ring-line-strong"
              }`}
            >
              <Avatar id={peer.userId} name={peer.name} />
            </button>
          );
        })}

        {overflow > 0 ? (
          <span className="grid size-7 place-items-center rounded-full border border-line bg-surface font-mono text-[10px] text-secondary">
            +{overflow}
          </span>
        ) : null}
      </div>

      <span className="hidden font-mono text-[11px] text-muted tabular-nums sm:inline">
        {others.length === 0
          ? "just you"
          : `${others.length} ${others.length === 1 ? "other" : "others"}`}
      </span>

      {editing && self ? (
        <form
          className="absolute top-9 right-0 z-30 w-56 rounded-panel border border-line bg-surface p-2.5 shadow-floating"
          onSubmit={(event) => {
            event.preventDefault();
            onRenameSelf(draft);
            setEditing(false);
          }}
        >
          <label
            htmlFor="display-name"
            className="mb-1.5 block text-[11px] font-medium tracking-[0.08em] text-muted uppercase"
          >
            Your name
          </label>
          <input
            id="display-name"
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={48}
            className="h-7 w-full rounded-control border border-line bg-surface-subtle px-2 text-xs outline-none focus-visible:border-line-strong"
          />
          <div className="mt-2 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="h-7 rounded-control px-2 text-xs text-secondary transition-colors hover:bg-surface-active hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-7 rounded-control bg-ink px-2.5 text-xs font-medium text-surface transition-opacity hover:opacity-90"
            >
              Save
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
