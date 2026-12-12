/** Options every builder takes, so a supervisor and a worker agree on a region. */
export type BuildOptions = {
  requestId: string;
  workerId: string;
  /** The person who asked: provenance a shared board can attribute. */
  by: string;
  /**
   * Stable per region, and shared by the supervisor and the worker.
   *
   * The frame id derives from it, which is what lets a supervisor reserve a
   * frame and its worker fill it without either needing the other's id.
   */
  regionId?: string;
  /** Top-left of the artifact in scene coordinates. */
  originX: number;
  originY: number;
  /**
   * Which half to emit. The supervisor draws frames first — the frame *is* the
   * reservation — and the worker then draws contents into it.
   */
  part?: "all" | "frame" | "contents";
  /** Injected so a test can pin `updated`; defaults to now. */
  now?: number;
};
