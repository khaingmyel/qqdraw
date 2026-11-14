import Link from "next/link";
import { SITE_DESCRIPTION } from "@/lib/site";

/**
 * The end of a page.
 *
 * Two things only: where else you can go, and what this thing is. There is no
 * legal row because the pages it would point at do not exist yet, and a footer
 * that advertises an empty shelf is worse than a short one.
 *
 * Everything here is a real destination — the product routes, and on the home
 * page its own sections. The footer is the last place a link should lie.
 */

export type FooterLink = { href: string; label: string };

/** Short labels on purpose: a footer is a map, not a bibliography. */
const LEGAL: readonly FooterLink[] = [
  { href: "/privacy", label: "Privacy" },
  { href: "/security", label: "Security" },
  { href: "/terms", label: "Terms" },
];

function Column({
  title,
  links,
}: {
  title: string;
  links: readonly FooterLink[];
}) {
  return (
    <nav aria-label={title}>
      <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
        {title}
      </p>
      <ul className="mt-3 space-y-2">
        {links.map((link) => {
          const className =
            "text-[13px] text-secondary transition-colors hover:text-ink";
          return (
            <li key={link.href}>
              {/* A plain anchor for a place on this page: the landing's smooth
                  scroll listens for `a[href^="#"]` and a router push would
                  fight it. */}
              {link.href.startsWith("#") ? (
                <a href={link.href} className={className}>
                  {link.label}
                </a>
              ) : (
                <Link href={link.href} className={className}>
                  {link.label}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function SiteFooter({
  product,
  sections,
  note = "Built on a fork of Excalidraw. Scenes are kept in the cloud.",
  inset = true,
  className = "",
}: {
  /** Where else the product goes from here. Each page names its own, so no
   * footer ever links to the page it is already on. */
  product: readonly FooterLink[];
  /** Anchors on this page. Left out where the page has no sections to point at. */
  sections?: readonly FooterLink[];
  /** The last thing the page says. A page with a rule to explain says it here. */
  note?: string;
  /** `false` inside a column that already carries the page's width and gutters. */
  inset?: boolean;
  /** Placement only — the outer element, for `mt-auto` in a column. */
  className?: string;
}) {
  const container = inset
    ? "mx-auto w-full max-w-6xl px-5"
    : "mx-auto w-full";

  return (
    <footer className={`border-t border-line ${className}`}>
      <div
        className={`${container} grid gap-8 py-10 ${
          sections ? "sm:grid-cols-2 lg:grid-cols-5" : "sm:grid-cols-2 lg:grid-cols-4"
        }`}
      >
        <div className="sm:col-span-2">
          <Link href="/" className="flex items-center gap-2">
            <span className="grid size-5 place-items-center rounded-card bg-ink text-[10px] font-semibold text-surface">
              Q
            </span>
            <span className="text-[13px] font-medium tracking-tight">
              qqdraw
            </span>
          </Link>
          <p className="mt-3 max-w-[36ch] text-[12px] leading-relaxed text-secondary">
            {SITE_DESCRIPTION}
          </p>
        </div>

        <Column title="Product" links={product} />
        {sections ? <Column title="On this page" links={sections} /> : null}
        <Column title="Legal" links={LEGAL} />
      </div>

      <div
        className={`${container} flex flex-col gap-2 border-t border-line py-4 text-[11px] text-muted sm:flex-row sm:items-center sm:justify-between`}
      >
        <p>{note}</p>
        <p className="font-mono">free while it is being built</p>
      </div>
    </footer>
  );
}
