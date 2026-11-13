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
    loading: () => (
      <div className="flex h-full w-full items-center justify-center">
        <p className="text-sm text-muted">Loading canvas…</p>
      </div>
    ),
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
