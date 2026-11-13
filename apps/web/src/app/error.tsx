"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="grid-surface grid min-h-dvh place-items-center bg-canvas px-6">
      <div className="max-w-md text-center">
        <p className="text-[11px] font-medium tracking-[0.08em] text-muted uppercase">
          Something broke
        </p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">
          The board couldn&rsquo;t load
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-secondary">
          {error.message || "An unexpected error occurred."}
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex h-8 items-center rounded-control bg-ink px-4 text-xs font-medium text-surface transition-opacity hover:opacity-90"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
