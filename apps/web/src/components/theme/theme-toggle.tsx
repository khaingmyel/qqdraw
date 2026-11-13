"use client";

import { useTheme } from "./theme-provider";

/**
 * 28×28 icon button, 4px radius, hairline border — the compact control from the
 * design system. Icons are drawn inline at a 16px box with 1.6 stroke so they
 * match the canvas tool icons.
 */
export function ThemeToggle() {
  const { mode, toggle } = useTheme();
  const dark = mode === "dark";

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={
        dark ? "Switch to light appearance" : "Switch to dark appearance"
      }
      title={dark ? "Light appearance" : "Dark appearance"}
      className="grid size-7 place-items-center rounded-control border border-line text-secondary transition-colors hover:bg-surface-active hover:text-ink"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {dark ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
          </>
        ) : (
          <path d="M20 14.5A8.5 8.5 0 019.5 4a8.5 8.5 0 1010.5 10.5z" />
        )}
      </svg>
    </button>
  );
}
