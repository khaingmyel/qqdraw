"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SceneElement, SceneFile } from "@qqdraw/shared";
import { BoardCanvas } from "@/components/board/board-canvas";
import type {
  StageHandle,
  StageTransport,
} from "@/components/board/excalidraw-stage";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { ApiError, clientApi } from "@/lib/api";
import {
  claimLocalBoard,
  clearLocalBoard,
  readLocalElements,
  readLocalFiles,
  saveLocalElements,
  saveLocalFiles,
} from "@/lib/local-scene";

/** How long a stroke may sit in memory before the browser is told about it. */
const PERSIST_DEBOUNCE_MS = 300;

/**
 * Where a signed-out "keep" goes.
 *
 * The sign-in wall names this page as its return path, so the trip ends back
 * here with `?keep=1` and the drawing is claimed the moment there is an account
 * to keep it in.
 */
const SIGN_IN_HREF = `/boards?next=${encodeURIComponent("/local?keep=1")}`;

/**
 * A board that needs no account.
 *
 * Same canvas as a shared board — same stage, same tools, same theme — with the
 * room removed: the transport that would send elements to a server writes them
 * to this browser instead. Nothing leaves the device until the reader asks for
 * the drawing to be kept, which is the one action here that needs an account.
 */
export function LocalBoard({
  signedIn,
  keepRequested,
}: {
  signedIn: boolean;
  /** Set when returning from sign-in: the drawing should go to a new board. */
  keepRequested: boolean;
}) {
  /** The scene as stored, kept in memory so a flush is a read-modify-write. */
  const elementsRef = useRef<SceneElement[]>([]);
  /** Batches that arrived since the last flush, latest version per id. */
  const pendingRef = useRef(new Map<string, SceneElement>());
  const timerRef = useRef<number | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Whether the saved scene is on the canvas.
   *
   * The canvas mounts empty at the scene origin, so revealing it earlier would
   * show a blank grid that fills in a moment later. Held back until the stored
   * elements are in it, then dissolved in — the same hand-off a shared board
   * makes on its first snapshot.
   */
  const [painted, setPainted] = useState(false);
  const claimedRef = useRef(false);

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pendingRef.current.size === 0) return;

    const byId = new Map(
      elementsRef.current.map((element) => [element.id, element]),
    );
    for (const [id, element] of pendingRef.current) byId.set(id, element);
    pendingRef.current.clear();

    elementsRef.current = [...byId.values()];
    saveLocalElements(elementsRef.current);
  }, []);

  const transport = useMemo<StageTransport>(
    () => ({
      sendElements: (elements) => {
        for (const element of elements) {
          pendingRef.current.set(element.id, element);
        }
        if (timerRef.current === null) {
          timerRef.current = window.setTimeout(flush, PERSIST_DEBOUNCE_MS);
        }
      },
      sendFiles: (files) => {
        void saveLocalFiles(files);
      },
      // Presence, follow and viewport describe a room this board does not have.
      sendPresence: () => {},
      sendFollow: () => {},
      sendViewport: () => {},
    }),
    [flush],
  );

  /**
   * The saved scene goes in as a "welcome", which is the stage's own word for a
   * full snapshot: it reconciles, then pushes anything it thinks the other side
   * is missing — here, the browser's copy.
   */
  const onReady = useCallback((stage: StageHandle) => {
    const elements = readLocalElements();
    elementsRef.current = elements;

    // Nothing stored: there is nothing to wait for, so the canvas can show
    // immediately rather than after an IndexedDB round trip.
    if (elements.length === 0) {
      setPainted(true);
      return;
    }

    void readLocalFiles().then((files: SceneFile[]) => {
      stage.applyWelcome({ elements, files });
      setPainted(true);
    });
  }, []);

  // A page close would otherwise lose up to one debounce of work.
  useEffect(() => {
    const persist = () => flush();
    window.addEventListener("pagehide", persist);
    document.addEventListener("visibilitychange", persist);
    return () => {
      window.removeEventListener("pagehide", persist);
      document.removeEventListener("visibilitychange", persist);
      persist();
    };
  }, [flush]);

  /**
   * Keeping the board is the one thing here that needs an account: the drawing
   * has been local until now, and this is the moment it is asked to outlive the
   * browser. Signed out, that means the sign-in wall, which sends the person
   * back here with `?keep=1` — and the effect below runs the claim.
   */
  const keep = useCallback(async () => {
    // Everything up to this moment must be on disk before the board is named,
    // or the import would arrive missing the last second of drawing.
    flush();
    setBusy(true);
    setError(null);

    try {
      const board = await clientApi.createBoard();
      claimLocalBoard(board.id);
      // Replace, so going back does not land on `?keep=1` and start a second
      // board for a scene that has already been handed over. A whole document
      // rather than a router move, because the board's address carries its id
      // and analytics must not be loaded in the page that opens it.
      window.location.replace(`/b/${board.id}`);
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : "Could not keep this board just now.",
      );
      setBusy(false);
    }
  }, [flush]);

  // Back from sign-in: the person already said "keep it", so do not ask again.
  useEffect(() => {
    if (!keepRequested || !signedIn || claimedRef.current) return;
    claimedRef.current = true;
    void keep();
  }, [keep, keepRequested, signedIn]);

  const startFresh = useCallback(async () => {
    if (
      !window.confirm(
        "Clear this board? It lives in this browser, so there is no other copy to fall back on.",
      )
    ) {
      return;
    }
    await clearLocalBoard();
    elementsRef.current = [];
    pendingRef.current.clear();
    window.location.reload();
  }, []);

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link href="/" className="flex items-center gap-2">
            <span className="grid size-5 place-items-center rounded-card bg-ink text-[10px] font-semibold text-surface">
              Q
            </span>
            <span className="text-[13px] font-medium tracking-tight">qqdraw</span>
          </Link>
          <span className="font-mono text-[10px] tracking-[0.06em] text-muted uppercase">
            local board
          </span>
          <span className="hidden truncate text-[11px] text-secondary sm:inline">
            saved in this browser only
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => void startFresh()}
            className="h-7 rounded-control border border-line px-2 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
          >
            Clear
          </button>
          {signedIn ? (
            <button
              type="button"
              onClick={() => void keep()}
              disabled={busy}
              title="Create a board on your account and copy this drawing into it"
              className="h-7 rounded-control bg-ink px-3 text-[11px] font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {busy ? "Keeping…" : "Keep this board"}
            </button>
          ) : (
            // The sign-in wall, not a bare Google redirect: a server with only
            // the development method is a server where that redirect 404s.
            <a
              href={SIGN_IN_HREF}
              title="Sign in, then this drawing is copied into a board you own"
              className="flex h-7 items-center rounded-control bg-ink px-3 text-[11px] font-medium text-surface transition-opacity hover:opacity-90"
            >
              Sign in to keep
            </a>
          )}
        </div>
      </header>

      {error ? (
        <p
          role="alert"
          className="border-b border-line bg-surface-subtle px-3 py-1.5 text-[11px] text-secondary"
        >
          {error}
        </p>
      ) : null}

      <div className="relative min-h-0 flex-1">
        <div
          className={`absolute inset-0 transition-opacity duration-200 ease-out motion-reduce:transition-none ${
            painted ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <BoardCanvas transport={transport} onReady={onReady} />
        </div>
      </div>
    </div>
  );
}
