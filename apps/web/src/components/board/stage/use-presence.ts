"use client";

import type { PointerTool, PresenceState } from "@qqdraw/shared";
import { useCallback, useRef, type RefObject } from "react";
import type { StageTransport } from "./types";

type PresenceOptions = {
  transportRef: RefObject<StageTransport>;
};

/**
 * This tab's own presence: the last pointer, the armed tool, the button, and
 * the selection, reported as one message so they can never disagree.
 */
export function usePresence({ transportRef }: PresenceOptions) {
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const selectedIdsRef = useRef<string[]>([]);
  /** Mirrored so a presence send always describes the whole pointer. */
  const activeToolRef = useRef<PointerTool>("selection");
  const buttonRef = useRef<PresenceState["button"]>("up");

  /**
   * One presence message describing the whole pointer. Every sender goes through
   * here so a tool change and a pointer move can never disagree about what the
   * other person is holding.
   */
  const sendPresenceNow = useCallback(() => {
    const pointer = lastPointerRef.current;
    transportRef.current.sendPresence({
      pointer: pointer
        ? { x: pointer.x, y: pointer.y, tool: activeToolRef.current }
        : null,
      button: buttonRef.current,
      selectedElementIds: selectedIdsRef.current,
    });
  }, [transportRef]);

  const handlePointerUpdate = useCallback(
    (payload: {
      // `CollaboratorPointerTool` on the canvas side; ignored here because the
      // armed tool comes from `appState.activeTool`, which is the real one.
      pointer: { x: number; y: number; tool: string };
      button: "down" | "up";
    }) => {
      lastPointerRef.current = { x: payload.pointer.x, y: payload.pointer.y };
      buttonRef.current = payload.button;
      sendPresenceNow();
    },
    [sendPresenceNow],
  );

  return {
    sendPresenceNow,
    handlePointerUpdate,
    activeToolRef,
    buttonRef,
    selectedIdsRef,
  };
}
