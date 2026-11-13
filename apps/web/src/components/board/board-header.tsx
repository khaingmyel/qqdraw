"use client";

import type { Peer } from "@qqdraw/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { CollabStatus } from "@/lib/collab/connection";
import type { Identity } from "@/lib/identity";
import { PresenceBar } from "./presence-bar";

const STATUS_COPY: Record<CollabStatus, { label: string; dot: string }> = {
  connecting: { label: "Connecting", dot: "bg-amber-500" },
  open: { label: "Live", dot: "bg-emerald-600" },
  reconnecting: { label: "Reconnecting", dot: "bg-amber-500 animate-pulse" },
  closed: { label: "Offline", dot: "bg-red-500" },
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
}: {
  boardId: string;
  title: string;
  onTitleChange: (title: string) => void;
  onTitleCommit: () => void;
  status: CollabStatus;
  peers: Peer[];
  self: Identity | null;
  onRenameSelf: (name: string) => void;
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
    <header className="z-20 flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line bg-paper/85 px-4 py-3 backdrop-blur-md sm:px-6">
      <Link
        href="/"
        className="grid size-8 shrink-0 place-items-center rounded-full border border-line text-muted transition-colors hover:border-ink/25 hover:text-ink"
        aria-label="Back to all boards"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path
            d="M8.5 2.5 4 7l4.5 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </Link>

      <div className="flex min-w-0 flex-1 items-center gap-3">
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
          className="min-w-0 flex-1 truncate border-b border-transparent bg-transparent pb-0.5 font-display text-lg leading-tight tracking-tight outline-none transition-colors hover:border-line focus:border-ink/30 sm:text-xl"
        />
        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[11px] font-medium text-muted"
          title={`Realtime status: ${statusCopy.label}`}
        >
          <span className={`size-1.5 rounded-full ${statusCopy.dot}`} />
          <span className="hidden sm:inline">{statusCopy.label}</span>
          <span className="sr-only sm:hidden">{statusCopy.label}</span>
        </span>
      </div>

      <div className="flex items-center gap-3">
        <PresenceBar peers={peers} self={self} onRenameSelf={onRenameSelf} />
        <button
          type="button"
          onClick={() => void copyShareLink()}
          className="rounded-full border border-line px-3 py-1.5 text-xs font-medium transition-colors hover:border-ink/25 hover:bg-surface"
        >
          {shareState === "copied" ? "Link copied" : "Share"}
        </button>
      </div>
    </header>
  );
}
