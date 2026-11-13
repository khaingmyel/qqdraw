"use client";

import { colorForId, initialsFor, type Peer } from "@qqdraw/shared";
import { useEffect, useRef, useState } from "react";
import type { Identity } from "@/lib/identity";

const MAX_VISIBLE_PEERS = 4;

export function avatarStyle(id: string) {
  const color = colorForId(id);
  return {
    backgroundColor: `${color}1f`,
    color,
    borderColor: `${color}59`,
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
      className={`grid size-8 place-items-center rounded-full border text-[11px] font-semibold uppercase tracking-wide ${className}`}
      style={avatarStyle(id)}
      aria-label={name}
    >
      {initialsFor(name)}
    </span>
  );
}

export function PresenceBar({
  peers,
  self,
  onRenameSelf,
}: {
  peers: Peer[];
  self: Identity | null;
  onRenameSelf: (name: string) => void;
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
    <div className="relative flex items-center gap-3">
      <div className="flex items-center -space-x-2">
        {self ? (
          <button
            type="button"
            onClick={() => {
              setDraft(self.name);
              setEditing((value) => !value);
            }}
            className="relative z-10 rounded-full outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink/30"
            aria-label="Edit your display name"
            aria-expanded={editing}
          >
            <Avatar id={self.userId} name={self.name} className="ring-2 ring-surface" />
          </button>
        ) : null}

        {others.slice(0, MAX_VISIBLE_PEERS).map((peer) => (
          <Avatar key={peer.userId} id={peer.userId} name={peer.name} />
        ))}

        {overflow > 0 ? (
          <span className="grid size-8 place-items-center rounded-full border border-line bg-surface text-[11px] font-medium text-muted">
            +{overflow}
          </span>
        ) : null}
      </div>

      {others.length > 0 ? (
        <span className="hidden text-xs text-muted sm:inline">
          {others.length === 1 ? "1 other here" : `${others.length} others here`}
        </span>
      ) : (
        <span className="hidden text-xs text-muted sm:inline">
          Just you, for now
        </span>
      )}

      {editing && self ? (
        <form
          className="absolute right-0 top-11 z-30 w-60 rounded-xl border border-line bg-surface p-3 shadow-lg shadow-ink/5"
          onSubmit={(event) => {
            event.preventDefault();
            onRenameSelf(draft);
            setEditing(false);
          }}
        >
          <label
            htmlFor="display-name"
            className="mb-1 block text-[11px] font-medium uppercase tracking-[0.08em] text-muted"
          >
            Your name
          </label>
          <input
            id="display-name"
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={48}
            className="w-full rounded-lg border border-line bg-paper px-2.5 py-1.5 text-sm outline-none focus:border-ink/40"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg px-2.5 py-1 text-xs text-muted hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-ink px-2.5 py-1 text-xs font-medium text-surface hover:bg-ink/90"
            >
              Save
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
