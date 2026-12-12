"use client";

import {
  STICKY_HEIGHT,
  STICKY_WIDTH,
  stickyElements,
  type SceneElement,
  type SceneFile,
  type PresenceState,
} from "@qqdraw/shared";
import type { WelcomeMessage } from "@/lib/collab/connection";
import type { ExportFormat, StageHandle } from "../excalidraw-stage";

export type SceneMessage =
  | { kind: "welcome"; message: WelcomeMessage }
  | { kind: "elements"; elements: SceneElement[] }
  | { kind: "files"; files: SceneFile[] };

/** Presence as this screen tracks it: one record per open connection. */
export type PresenceRecord = PresenceState & { userId: string };

export function deliver(stage: StageHandle, message: SceneMessage): void {
  switch (message.kind) {
    case "welcome":
      stage.applyWelcome({
        elements: message.message.elements,
        files: message.message.files,
      });
      break;
    case "elements":
      stage.applyRemoteElements(message.elements);
      break;
    case "files":
      stage.applyRemoteFiles(message.files);
      break;
  }
}

/** A blank note in the middle of what this person can see. */
export function addStickyNote(stage: StageHandle | null): void {
  if (!stage) return;

  const view = stage.visibleBounds();
  const centre = view
    ? { x: view.x + view.width / 2, y: view.y + view.height / 2 }
    : { x: 0, y: 0 };

  stage.addElements(
    stickyElements({
      // Unique per note, so two quick clicks cannot collide — the id seeds both
      // the box and its words.
      id: crypto.randomUUID(),
      x: Math.round(centre.x - STICKY_WIDTH / 2),
      y: Math.round(centre.y - STICKY_HEIGHT / 2),
    }),
    // Selected, so the new note is visibly the one you just made, and so it is
    // the thing the next keystroke or drag acts on.
    { select: true },
  );
}

/**
 * Downloads the board this tab is rendering.
 *
 * The only surface here with no agent equivalent: the file comes from this
 * tab's canvas, and the server holds elements rather than pictures.
 */
export async function exportBoard(
  stage: StageHandle | null,
  title: string,
  format: ExportFormat,
): Promise<void> {
  const blob = await stage?.exportScene(format);
  if (!blob) return;

  const extension = format === "json" ? "excalidraw" : format;
  const slug =
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "board";

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slug}.${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
