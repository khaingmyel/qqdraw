"use client";

import type { Peer } from "@qqdraw/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { CollabStatus } from "@/lib/collab/connection";
import type { Identity } from "@/lib/identity";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { PresenceBar } from "./presence-bar";

/**
 * Status is text plus a small square, never a coloured dot — the design system
 * keeps colour out of the chrome (docs/design-system.md §1).
 */
const STATUS_COPY: Record<CollabStatus, { label: string; live: boolean }> = {
  connecting: { label: "Connecting", live: false },
  open: { label: "Live", live: true },
  reconnecting: { label: "Reconnecting", live: false },
  closed: { label: "Offline", live: false },
};

export function BoardHeader({
  boardId,
  title,
  onTitleChange,
  onTitleCommit,
  status,
  peers,
  self,
  onRenameSelf,
  followingUserId,
  onFollowUser,
}: {
  boardId: string;
  title: string;
  onTitleChange: (title: string) => void;
  onTitleCommit: () => void;
  status: CollabStatus;
  peers: Peer[];
  self: Identity | null;
  onRenameSelf: (name: string) => void;
  followingUserId: string | null;
  onFollowUser: (userId: string) => void;
}) {
  const [shareState, setShareState] = useState<"idle" | "copied">("idle");
  const statusCopy = STATUS_COPY[status];

  useEffect(() => {
    if (shareState !== "copied") return;
    const timer = window.setTimeout(() => setShareState("idle"), 1600);
    return () => window.clearTimeout(timer);
  }, [shareState]);

  async function copyShareLink() {
    const url = `${window.location.origin}/b/${boardId}`;
    try {
      await navigator.clipboard.writeText(url);
      setShareState("copied");
    } catch {
      window.prompt("Copy this board link", url);
    }
  }

  return (
    <header className="z-20 flex h-10 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
      <Link
        href="/boards"
        className="grid size-7 shrink-0 place-items-center rounded-control border border-line text-secondary transition-colors hover:bg-surface-active hover:text-ink"
        aria-label="Back to all boards"
      >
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
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </Link>

      <div className="flex min-w-0 flex-1 items-center gap-2">
        <input
          value={title}
          onChange={(event) => onTitleChange(event.target.value)}
          onBlur={onTitleCommit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          aria-label="Board title"
          maxLength={120}
          className="min-w-0 flex-1 truncate rounded-control bg-transparent px-1.5 py-1 text-sm font-medium outline-none transition-colors hover:bg-surface-subtle focus-visible:bg-surface-subtle"
        />

        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-control border border-line px-2 py-1 font-mono text-[11px] text-secondary"
          title={`Realtime status: ${statusCopy.label}`}
        >
          <span
            aria-hidden="true"
            className={`size-1.5 rounded-[1px] ${
              statusCopy.live ? "bg-ink" : "bg-muted"
            }`}
          />
          {statusCopy.label}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <PresenceBar
          peers={peers}
          self={self}
          onRenameSelf={onRenameSelf}
          followingUserId={followingUserId}
          onFollowUser={onFollowUser}
        />
        <button
          type="button"
          onClick={() => void copyShareLink()}
          className="h-7 rounded-control border border-line px-2.5 text-xs font-medium transition-colors hover:bg-surface-active"
        >
          {shareState === "copied" ? "Copied" : "Share"}
        </button>
        <ThemeToggle />
      </div>
    </header>
  );
}
