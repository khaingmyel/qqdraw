import type { SceneStyle } from "./cursor";

const ROWS = [
  { at: "19:41:02", op: "elements", detail: "rect · x 412 → 796", meta: "+2" },
  { at: "19:41:03", op: "elements", detail: "text · v4 → v5", meta: "+1" },
  { at: "19:41:06", op: "presence", detail: "Ada · 318, 204", meta: "ptr" },
  { at: "19:41:07", op: "files", detail: "image/png · 184 KB", meta: "+1" },
  { at: "19:41:09", op: "elements", detail: "frame · deleted · v7", meta: "−1" },
  { at: "19:41:11", op: "flush", detail: "postgres · 6 elements", meta: "1.5s" },
];

/**
 * Scroll scene: the room's traffic, filling in as you read it.
 *
 * Each row's opacity is a function of `--p` and its own index, so rows go live
 * one after another rather than the whole block fading — a log being written,
 * which is what a board is.
 */
export function LedgerScene() {
  return (
    <div
      data-scene
      className="overflow-hidden rounded-panel border border-line bg-surface shadow-card"
      style={{ "--n": ROWS.length } as SceneStyle}
    >
      <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
        <span className="font-mono text-[10px] text-muted">
          scene / board 4f2a
        </span>
        <span className="ledger-live flex items-center gap-1.5 font-mono text-[10px] text-secondary">
          <span className="size-1.5 rounded-full bg-ink" />
          saved
        </span>
      </div>

      <ol>
        {ROWS.map((row, index) => (
          <li
            key={`${row.at}-${row.op}`}
            className="ledger-row flex items-baseline gap-3 border-b border-line px-3.5 py-2 font-mono text-[11px] tabular-nums last:border-0"
            style={{ "--i": index } as SceneStyle}
          >
            <span className="w-[58px] shrink-0 text-muted">{row.at}</span>
            <span className="w-[64px] shrink-0 text-secondary">{row.op}</span>
            <span className="flex-1 truncate text-ink">{row.detail}</span>
            <span className="shrink-0 text-muted">{row.meta}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
