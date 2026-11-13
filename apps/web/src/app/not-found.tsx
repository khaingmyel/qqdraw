import Link from "next/link";

export default function NotFound() {
  return (
    <div className="grid-surface grid min-h-dvh place-items-center bg-canvas px-6">
      <div className="max-w-md text-center">
        <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
          404
        </p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">
          This board isn&rsquo;t here
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-secondary">
          It may have been deleted, or the link is missing a character. A private
          board only opens for its owner and the people they invited — sign in
          and open the link again if you were expecting to see it.
        </p>
        <Link
          href="/boards"
          className="mt-6 inline-flex h-8 items-center rounded-control bg-ink px-4 text-xs font-medium text-surface transition-opacity hover:opacity-90"
        >
          Back to boards
        </Link>
      </div>
    </div>
  );
}
