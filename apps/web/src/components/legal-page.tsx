import Link from "next/link";
import type { ReactNode } from "react";
import { SiteFooter } from "./site-footer";
import { ThemeToggle } from "./theme/theme-toggle";

/**
 * The frame both legal documents share.
 *
 * A reading column, not a marketing page: one measure of text, a header that
 * says where you are, and the site footer underneath. The prose styling lives
 * on the body wrapper as descendant rules so the documents themselves read as
 * plain HTML — a policy is edited far more often than it is designed.
 */

export const LEGAL_PRODUCT = [
  { href: "/", label: "About qqdraw" },
  { href: "/boards", label: "Your boards" },
  { href: "/local", label: "Draw without an account" },
] as const;

export function LegalPage({
  title,
  updated,
  lead,
  eyebrow = "Legal",
  children,
}: {
  title: string;
  /** The date this version came into force, spelled out. */
  updated: string;
  /** The one paragraph a reader should leave with if they read nothing else. */
  lead: string;
  /** The small label above the title. Legal documents keep the default. */
  eyebrow?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <div className="mx-auto w-full max-w-3xl flex-1 px-5 sm:px-8">
        <header className="flex h-12 items-center justify-between border-b border-line">
          <div className="flex items-center gap-2 text-xs text-secondary">
            <Link
              href="/"
              className="grid size-4 place-items-center rounded-card bg-ink text-[10px] font-medium text-surface"
              aria-label="qqdraw home"
            >
              Q
            </Link>
            <Link href="/" className="transition-colors hover:text-ink">
              qqdraw
            </Link>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-muted"
              aria-hidden="true"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
            <span className="font-medium text-ink">{title}</span>
          </div>

          <ThemeToggle />
        </header>

        <main className="py-14 sm:py-16">
          <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
            {eyebrow}
          </p>
          <h1 className="mt-3 text-[clamp(1.8rem,3vw,2.4rem)] leading-[1.05] font-semibold tracking-[-0.03em]">
            {title}
          </h1>
          <p className="mt-3 font-mono text-[11px] text-muted">
            Last updated {updated}
          </p>

          <p className="mt-8 max-w-[62ch] text-sm leading-relaxed text-secondary">
            {lead}
          </p>

          <div
            className="mt-4 max-w-[62ch] text-sm leading-relaxed text-secondary
              [&_h2]:mt-10 [&_h2]:text-[15px] [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-ink
              [&_p]:mt-3
              [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_li]:marker:text-line-strong
              [&_strong]:font-medium [&_strong]:text-ink
              [&_a]:underline [&_a]:decoration-line-strong [&_a]:underline-offset-2 [&_a:hover]:text-ink"
          >
            {children}
          </div>
        </main>
      </div>

      <SiteFooter product={LEGAL_PRODUCT} />
    </div>
  );
}
