"use client";

import type { Collaborator, SocketId } from "@excalidraw/excalidraw/types";
import { colorForPeer } from "@qqdraw/shared";
import type { CollaboratorView } from "./types";

/**
 * Turns the wire-facing collaborator views into the map Excalidraw draws
 * cursors from. Kept apart from the flush so the mapping itself can be read
 * (and tested) without an imperative API in hand.
 */
export function toCollaboratorMap(
  views: CollaboratorView[],
): Map<SocketId, Collaborator> {
  const map = new Map<SocketId, Collaborator>();

  for (const view of views) {
    const selectedElementIds: Record<string, true> = {};
    for (const id of view.selectedElementIds) selectedElementIds[id] = true;

    map.set(view.socketId as SocketId, {
      id: view.userId,
      socketId: view.socketId as SocketId,
      username: view.name,
      // Same palette as the presence chips, so an avatar and a cursor are
      // recognisably the same person. Agents are the exception: they take the
      // one achromatic pair, because a collaborator's hue means "a person".
      // Honoured by the fork's `getClientColor` (qqdraw divergence).
      color: colorForPeer({ userId: view.userId, kind: view.kind }),
      pointer: view.pointer
        ? {
            x: view.pointer.x,
            y: view.pointer.y,
            // The fork draws the peer's tool as its cursor; a peer that does
            // not say gets upstream's pointer. An agent always gets the
            // pointer: it is a colleague at the board, so it should look like
            // one, and the label it wears is its task. A 13px toolbar glyph
            // also turns to a smudge, which reads as a bug rather than as a
            // cursor.
            tool:
              view.kind === "agent" ? "pointer" : view.pointer.tool ?? "pointer",
          }
        : undefined,
      button: view.button,
      selectedElementIds,
    });
  }

  return map;
}

/**
 * A one-line summary of where every remote cursor is. Presence is invisible
 * when it stops working, so this is what says what reached the canvas whenever
 * the set of remote cursors changes. Dev only.
 */
export function describeCollaborators(views: CollaboratorView[]): string {
  return views
    .map(
      (view) =>
        `${view.name}@${view.socketId.slice(0, 8)}${
          view.pointer
            ? `(${Math.round(view.pointer.x)},${Math.round(view.pointer.y)})`
            : "(no pointer)"
        }`,
    )
    .join(", ");
}
