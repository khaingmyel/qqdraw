import type { CSSProperties } from "react";
import { presenceColorForId } from "@qqdraw/shared";

/** Inline styles that carry the scene's custom properties. */
export type SceneStyle = CSSProperties & {
  [key: `--${string}`]: string | number;
};

type CursorProps = {
  /** Any stable string: the colour comes from the same function the app uses. */
  id: string;
  name: string;
  /** The selected tool, shown after the name as the product does. */
  tool?: string;
  className?: string;
  style?: SceneStyle;
};

/**
 * A remote cursor. Deliberately the same shape as the one on the canvas: a
 * filled pointer outlined in the darker shade of the person's colour, and a
 * name chip in the light shade. This is the one place the design system spends
 * colour, because identity is what the colour means.
 */
export function Cursor({ id, name, tool, className = "", style }: CursorProps) {
  const colour = presenceColorForId(id);

  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute z-10 flex items-start ${className}`}
      style={style}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 16 16"
        className="shrink-0 drop-shadow-[0_1px_1px_rgb(0_0_0_/_0.18)]"
      >
        <path
          d="M2.4 1.2 12.9 7.6l-4.7 1.1-1.8 4.5z"
          fill={colour.background}
          stroke={colour.stroke}
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
      </svg>
      <span
        className="mt-3 ml-px rounded-[3px] px-[5px] py-[2px] font-mono text-[10px] leading-none font-medium whitespace-nowrap"
        style={{ backgroundColor: colour.background, color: colour.stroke }}
      >
        {tool ? `${name} · ${tool}` : name}
      </span>
    </span>
  );
}
