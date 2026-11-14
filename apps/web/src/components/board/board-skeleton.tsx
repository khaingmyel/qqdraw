"use client";

import { useEffect, useState } from "react";

/**
 * The board's first paint: the surface, before the room has said what is on it.
 *
 * A canvas is the wrong thing to show while the snapshot is still in flight. It
 * mounts at the scene origin and the snapshot then frames the work with
 * `fitToContent`, so the person watches an empty grid teleport into their
 * diagram — the first thing they see is a mistake correcting itself. The surface
 * the canvas is about to paint on, with one quiet mark on it, is honest about
 * what is happening: nothing is known yet. The work then arrives already framed,
 * and the surface underneath has not moved.
 *
 * The colour is the canvas colour on purpose — `viewBackgroundColor` is the same
 * token — so the crossfade never shows a seam between the placeholder and the
 * board it stands in for.
 */

/** Long enough to read as a dissolve, short enough that nobody waits on it. */
const FADE_MS = 200;

/**
 * How long the surface stays bare before it admits to loading.
 *
 * Most boards open in well under this, and a mark that appears for one frame is
 * worse than no mark at all: the point of the placeholder is calm, and a flash
 * of three dots is not calm. The colour underneath is already the board, so a
 * quick load is simply the board arriving.
 */
const MARK_DELAY_MS = 250;

export function BoardSkeleton({ ready }: { ready: boolean }) {
  /**
   * Stays mounted one fade past `ready`, so the last frame of the placeholder is
   * the first frame of the board rather than a hole between the two. A canvas
   * cannot animate its own unmount, so the placeholder holds the space instead.
   */
  const [gone, setGone] = useState(false);
  const [markVisible, setMarkVisible] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => setGone(true), FADE_MS);
    return () => window.clearTimeout(timer);
  }, [ready]);

  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setMarkVisible(true), MARK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [ready]);

  if (gone) return null;

  return (
    <div
      // A placeholder is not content: the screen reader is told once, by the
      // live status the board screen renders beside this, not by three dots.
      aria-hidden="true"
      className={`absolute inset-0 z-40 grid place-items-center bg-canvas transition-opacity duration-200 ease-out motion-reduce:transition-none ${
        ready ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      {/*
        Three dots: the smallest thing that reads as working, and the same mark
        the agent rail pulses while it waits, so the two loading moments in this
        product look like the same product. Motion is opt-in — a reduced-motion
        reader gets the still dots, which still say "not yet".
      */}
      <div
        className={`flex items-center gap-1.5 transition-opacity duration-150 ease-out motion-reduce:transition-none ${
          markVisible ? "opacity-100" : "opacity-0"
        }`}
      >
        {[0, 1, 2].map((index) => (
          <span
            key={index}
            style={{ animationDelay: `${index * 160}ms` }}
            className="size-1 rounded-full bg-muted motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}
