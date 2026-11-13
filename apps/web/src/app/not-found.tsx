import Link from "next/link";

export default function NotFound() {
  return (
    <div className="paper-grid grid min-h-dvh place-items-center px-6">
      <div className="max-w-md text-center">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
          404
        </p>
        <h1 className="mt-3 font-display text-4xl tracking-tight">
          This board isn&rsquo;t here
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          It may have been deleted, or the link is missing a character. The
          board list is a safe place to start again.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex rounded-full bg-ink px-4 py-2 text-sm font-medium text-surface transition-opacity hover:opacity-90"
        >
          Back to boards
        </Link>
      </div>
    </div>
  );
}
