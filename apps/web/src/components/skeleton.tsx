import type { CSSProperties } from "react";

/**
 * One bone.
 *
 * Skeletons stay inside the surface ramp — no second palette, no shimmer
 * gradient — and pulse only when the reader allows motion. Sizing comes from the
 * call site because the call site is the only thing that knows the real geometry:
 * a bone should stand exactly where the thing it replaces will stand.
 */
export function Skeleton({
  className = "",
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden="true"
      style={style}
      className={`motion-safe:animate-pulse bg-surface-active ${className}`}
    />
  );
}
