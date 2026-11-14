"use client";

import type {
  BoardVisibility,
  JoinRequest,
  Peer,
  ScaffoldTemplate,
} from "@qqdraw/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { CollabStatus } from "@/lib/collab/connection";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import type { ExportFormat } from "./excalidraw-stage";
import { BoardHeaderMenu } from "./board-header-menu";
import { ExportMenu } from "./export-menu";
import { MembersPanel } from "./members-panel";
import { TemplateGallery } from "./template-gallery";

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

const VISIBILITY_COPY: Record<
  BoardVisibility,
  { label: string; hint: string }
> = {
  public: {
    label: "Public",
    hint: "Public — anyone with the link can open this board, no account needed",
  },
  private: {
    label: "Private",
    hint: "Private — only you and invited members can open this board",
  },
};

function LockGlyph() {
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
      <rect x="5" y="11" width="14" height="9" rx="1.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function GlobeGlyph() {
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
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12h16M12 4c2.2 2.4 3.3 5.1 3.3 8s-1.1 5.6-3.3 8c-2.2-2.4-3.3-5.1-3.3-8S9.8 6.4 12 4z" />
    </svg>
  );
}

function ShareGlyph() {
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
      <path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1" />
      <path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1" />
    </svg>
  );
}

function CopiedGlyph() {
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
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function ListGlyph() {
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
      <path d="M4 7h16M4 12h10M4 17h13" />
    </svg>
  );
}

export function BoardHeader({
  boardId,
  ownerId,
  title,
  onTitleChange,
  onTitleCommit,
  status,
  peers,
  selfUserId,
  isGuest,
  selfName,
  onRenameSelf,
  followingUserId,
  onFollowUser,
  visibility,
  canManage,
  visibilityPending,
  onToggleVisibility,
  waiting,
  requests,
  onApproveGuest,
  onDenyGuest,
  agentBusy,
  onPickTemplate,
  outlineOpen,
  onToggleOutline,
  onExport,
}: {
  boardId: string;
  ownerId: string | null;
  title: string;
  onTitleChange: (title: string) => void;
  onTitleCommit: () => void;
  status: CollabStatus;
  peers: Peer[];
  /** The id the server assigned this connection: account id when signed in. */
  selfUserId: string | null;
  isGuest: boolean;
  selfName: string;
  onRenameSelf: (name: string) => void;
  followingUserId: string | null;
  onFollowUser: (userId: string) => void;
  visibility: BoardVisibility;
  /** The owner, and only the owner, may change title and visibility. */
  canManage: boolean;
  visibilityPending: boolean;
  onToggleVisibility: () => void;
  /** This guest is at the door, waiting on the host. */
  waiting: boolean;
  /** Guests knocking, newest last. Only the owner is ever sent any. */
  requests: JoinRequest[];
  onApproveGuest: (socketId: string) => void;
  onDenyGuest: (socketId: string) => void;
  /** A turn is running, so the room would refuse a template asked for now. */
  agentBusy: boolean;
  onPickTemplate: (template: ScaffoldTemplate) => void;
  outlineOpen: boolean;
  onToggleOutline: () => void;
  onExport: (format: ExportFormat) => void;
}) {
  const [shareState, setShareState] = useState<"idle" | "copied">("idle");
  const statusCopy = waiting
    ? { label: "Waiting", live: false }
    : STATUS_COPY[status];
  const visibilityCopy = VISIBILITY_COPY[visibility];
  const isPrivate = visibility === "private";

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
          readOnly={!canManage}
          aria-label="Board title"
          maxLength={120}
          className="min-w-0 flex-1 truncate rounded-control bg-transparent px-1.5 py-1 text-sm font-medium outline-none transition-colors hover:bg-surface-subtle focus-visible:bg-surface-subtle read-only:hover:bg-transparent"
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
          {/* On a phone the square is the whole pill, so the word has to come
              from somewhere; from sm up the visible word is the name, and
              repeating it in an sr-only span would announce it twice. */}
          <span className="hidden sm:inline">{statusCopy.label}</span>
          <span className="sr-only sm:hidden">{statusCopy.label}</span>
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {/* Board actions first: opening with a template, reading the sections,
            taking the board away. They are about the drawing; the rest of this
            row is about who may see it. */}
        <TemplateGallery busy={agentBusy} onPick={onPickTemplate} />

        {/* Sections moves into the overflow menu below md, where the header
            needs the width for the title more than it needs the button. */}
        <div className="hidden md:block">
          <button
            type="button"
            onClick={onToggleOutline}
            aria-pressed={outlineOpen}
            title="Sections on this board"
            className={`inline-flex h-7 items-center gap-1.5 rounded-control border border-line px-2.5 text-xs font-medium transition-colors ${
              outlineOpen ? "bg-surface-active text-ink" : "hover:bg-surface-active"
            }`}
          >
            <ListGlyph />
            <span className="hidden md:inline">Sections</span>
          </button>
        </div>

        {/* Below lg these three fold into the overflow menu: they are about the
            file and the account rather than the drawing, and on a phone they
            were squeezing the title down to a sliver. */}
        <div className="hidden lg:block">
          <ExportMenu onExport={onExport} />
        </div>

        {/* Presence and access live in one panel: the header keeps its space. */}
        <MembersPanel
          boardId={boardId}
          ownerId={ownerId}
          canManage={canManage}
          peers={peers}
          selfUserId={selfUserId}
          isGuest={isGuest}
          followingUserId={followingUserId}
          onFollowUser={onFollowUser}
          onRenameSelf={onRenameSelf}
          selfName={selfName}
          requests={requests}
          onApproveGuest={onApproveGuest}
          onDenyGuest={onDenyGuest}
        />

        {/* The access rule is not a menu item: it stays in the header from `sm`
            up, so "who can open this" is never a guess. Below `sm` the same
            fact is the first line of the overflow menu, where the width is. */}
        <div className="hidden sm:block">
          {canManage ? (
            <button
              type="button"
              onClick={onToggleVisibility}
              disabled={visibilityPending}
              aria-pressed={isPrivate}
              title={`${visibilityCopy.hint}. Click to make this board ${
                isPrivate ? "public" : "private"
              }.`}
              className="inline-flex h-7 items-center gap-1.5 rounded-control border border-line px-2.5 text-xs font-medium transition-colors hover:bg-surface-active disabled:opacity-50"
            >
              {isPrivate ? <LockGlyph /> : <GlobeGlyph />}
              <span className="hidden sm:inline">{visibilityCopy.label}</span>
            </button>
          ) : (
            <span
              className="inline-flex h-7 items-center gap-1.5 rounded-control border border-line px-2.5 font-mono text-[11px] text-secondary"
              title={visibilityCopy.hint}
            >
              {isPrivate ? <LockGlyph /> : <GlobeGlyph />}
              <span className="hidden sm:inline">{visibilityCopy.label}</span>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => void copyShareLink()}
          title={
            shareState === "copied"
              ? isPrivate
                ? "Copied — only you and invited members can open it"
                : "Copied — anyone with the link can open it"
              : isPrivate
                ? "Copy the link — only you and the members you invited can open it"
                : "Copy a link anyone can open"
          }
          className="inline-flex h-7 items-center justify-center gap-1.5 rounded-control border border-line px-2.5 text-xs font-medium transition-colors hover:bg-surface-active"
        >
          {/* Below sm the button is only a glyph, so its name comes from a
              label beside it. From sm up the visible word is the name — and it
              has to *be* "Share", not a longer phrase that hides it, because
              that is what a voice-control user will say. */}
          <span className="sm:hidden" aria-hidden="true">
            {shareState === "copied" ? <CopiedGlyph /> : <ShareGlyph />}
          </span>
          <span className="sr-only sm:hidden">
            {shareState === "copied"
              ? isPrivate
                ? "Link copied. Only you and invited members can open this board."
                : "Link copied. Anyone with the link can open this board."
              : "Share this board"}
          </span>
          <span className="hidden sm:inline">
            {shareState === "copied" ? "Copied" : "Share"}
          </span>
        </button>

        <div className="hidden lg:block">
          <ThemeToggle />
        </div>

        <div className="lg:hidden">
          <BoardHeaderMenu
            visibility={visibility}
            canManage={canManage}
            visibilityPending={visibilityPending}
            onToggleVisibility={onToggleVisibility}
            onExport={onExport}
            outlineOpen={outlineOpen}
            onToggleOutline={onToggleOutline}
          />
        </div>
      </div>
    </header>
  );
}
