"use client";

/**
 * The shortcut sheet's trigger, in the app's bottom-right cluster.
 *
 * Excalidraw's own help island is hidden (`globals.css`) because it sat in the
 * fork's footer on a different size and radius than the app's controls. Its
 * dialog is still the sheet worth opening — it is themed to the design system
 * there too — so this button forwards a click to that hidden trigger rather
 * than duplicating sixty rows of shortcuts in the app.
 */
export function BoardHelpButton() {
  return (
    <button
      type="button"
      onClick={() =>
        document.querySelector<HTMLElement>(".help-icon")?.click()
      }
      aria-label="Keyboard shortcuts"
      title="Keyboard shortcuts — ?"
      data-help-toggle=""
      className="grid size-7 place-items-center rounded-control border border-line bg-glass text-secondary shadow-floating backdrop-blur-md transition-colors hover:bg-surface-active hover:text-ink"
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 13.5a1.5 1.5 0 0 1 1-1.5a2.6 2.6 0 1 0-3-4" />
        <path d="M12 16.6h.01" />
      </svg>
    </button>
  );
}
