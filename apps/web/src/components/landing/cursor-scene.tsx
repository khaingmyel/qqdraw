import { Cursor, type SceneStyle } from "./cursor";

/**
 * Scroll scene: three people arrive at the same reference.
 *
 * `data-scene` makes `SmoothScroll` write `--p` (0→1) on this element as it
 * crosses the viewport, and the CSS does the rest: each cursor translates
 * `--dx`/`--dy` percent of the field, and the selection outline appears at the
 * end. Nothing here re-renders while you scroll.
 */
export function CursorScene() {
  return (
    <div
      data-scene
      className="scene-field relative h-[340px] overflow-hidden rounded-panel border border-line bg-canvas shadow-card"
    >
      <div
        className="grid-surface absolute inset-0 opacity-80"
        aria-hidden="true"
      />

      <span className="absolute top-3 left-3.5 font-mono text-[10px] text-muted">
        board / spring-palette
      </span>
      <span className="absolute top-3 right-3.5 font-mono text-[10px] text-muted">
        3 in the room
      </span>

      {/* The reference everyone converges on, dashed until it is selected. */}
      <div className="absolute top-[18%] left-[58%] h-[54%] w-[30%] rounded-card border border-dashed border-line-strong bg-surface/70">
        <div className="scene-selection pointer-events-none absolute -inset-[3px]">
          <span className="absolute size-full rounded-card border border-ink" />
          <span className="absolute -top-[2.5px] -left-[2.5px] size-[5px] border border-ink bg-canvas" />
          <span className="absolute -top-[2.5px] -right-[2.5px] size-[5px] border border-ink bg-canvas" />
          <span className="absolute -bottom-[2.5px] -left-[2.5px] size-[5px] border border-ink bg-canvas" />
          <span className="absolute -right-[2.5px] -bottom-[2.5px] size-[5px] border border-ink bg-canvas" />
        </div>

        <div className="flex h-full flex-col justify-between p-3">
          <span className="text-[11px] text-muted">IMAGE</span>
          <span className="font-mono text-[10px] text-muted">1200 × 900</span>
        </div>
      </div>

      <Cursor
        id="ada"
        name="Ada"
        tool="note"
        className="scene-cursor top-[74%] left-[14%]"
        style={{ "--dx": 38, "--dy": -28 } as SceneStyle}
      />
      <Cursor
        id="bo"
        name="Bo"
        tool="pan"
        className="scene-cursor top-[22%] left-[26%]"
        style={{ "--dx": 30, "--dy": 18 } as SceneStyle}
      />
      <Cursor
        id="cy"
        name="Cy"
        tool="pen"
        className="scene-cursor top-[86%] left-[84%]"
        style={{ "--dx": -22, "--dy": -28 } as SceneStyle}
      />

      <span className="absolute bottom-3 left-3.5 font-mono text-[10px] text-muted">
        one connection, one cursor
      </span>
    </div>
  );
}
