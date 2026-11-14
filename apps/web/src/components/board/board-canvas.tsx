"use client";

import dynamic from "next/dynamic";
import type { StageHandle, StageTransport } from "./excalidraw-stage";

/**
 * Excalidraw touches `Element.prototype` at module scope, so it cannot be
 * server-rendered. `ssr: false` must live in a Client Component.
 */
const ExcalidrawStage = dynamic(
  () => import("./excalidraw-stage").then((module) => module.ExcalidrawStage),
  {
    ssr: false,
    // The board screen holds a placeholder over this until the snapshot is in the
    // canvas, so this fallback is only ever the surface underneath it: no words,
    // no flash of a different page.
    loading: () => <div className="h-full w-full bg-canvas" />,
  },
);

export type BoardCanvasProps = {
  transport: StageTransport;
  onReady: (handle: StageHandle) => void;
  onFollowChange?: (userId: string | null) => void;
};

export function BoardCanvas({
  transport,
  onReady,
  onFollowChange,
}: BoardCanvasProps) {
  return (
    <ExcalidrawStage
      transport={transport}
      onReady={onReady}
      onFollowChange={onFollowChange}
    />
  );
}
