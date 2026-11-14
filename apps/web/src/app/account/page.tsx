import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  DeleteAccountForm,
  SignOutEverywhereForm,
} from "@/components/account/account-forms";
import { SiteFooter, type FooterLink } from "@/components/site-footer";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { accountExportUrl } from "@/lib/api";
import { currentSession } from "@/lib/session";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Account — qqdraw",
  description:
    "Take a copy of your data, end every session, or delete your account.",
  // Reachable only with a session; a crawler has nothing to see.
  index: false,
});

/**
 * A signed-out visitor is answered with a real redirect rather than a streamed
 * skeleton that repairs itself: there is no account to show, and `/boards` is
 * where the sign-in door is.
 */
export const instant = false;

const PRODUCT: readonly FooterLink[] = [
  { href: "/boards", label: "Your boards" },
  { href: "/local", label: "Draw without an account" },
  { href: "/security", label: "How your data is protected" },
];

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-10 border-t border-line pt-6">
      <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
        {title}
      </h2>
      <div className="mt-3 max-w-[62ch] text-sm leading-relaxed text-secondary">
        {children}
      </div>
    </section>
  );
}

export default async function AccountPage() {
  const { user } = await currentSession();
  if (!user) redirect("/boards");

  return (
    <div className="grid-surface min-h-dvh bg-canvas">
      <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-5 sm:px-8">
        <header className="flex h-10 items-center justify-between border-b border-line">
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
            <Link href="/boards" className="transition-colors hover:text-ink">
              Boards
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
            <span className="font-medium text-ink">Account</span>
          </div>

          <ThemeToggle />
        </header>

        <main className="flex-1 py-12">
          <h1 className="text-2xl leading-tight font-semibold tracking-tight">
            Your account
          </h1>
          <p className="mt-3 font-mono text-xs text-muted">{user.email}</p>

          <Section title="Take a copy">
            <p>
              One JSON file: every board you own, with its drawing, images,
              comments and chat, plus the boards you have been invited to by
              name. It opens without this service and needs no account.
            </p>
            <a
              href={accountExportUrl()}
              className="mt-4 inline-flex h-8 items-center rounded-control border border-line px-3 text-xs font-medium text-ink transition-colors hover:bg-surface-active"
            >
              Download everything (JSON)
            </a>
            <p className="mt-3 text-[11px]">
              A single board can also leave as PNG, SVG or a scene file from the
              board&rsquo;s own menu.
            </p>
          </Section>

          <Section title="Sessions">
            <p>
              Signing out everywhere ends every session on this account,
              including this browser. Your boards and the people on them are
              untouched.
            </p>
            <div className="mt-4">
              <SignOutEverywhereForm />
            </div>
          </Section>

          <Section title="Delete this account">
            <p>This removes, for good:</p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 marker:text-line-strong">
              <li>every board you own, and the images only it used;</li>
              <li>your membership of every board you were invited to;</li>
              <li>every session, on every device.</li>
            </ul>
            <p className="mt-3">
              There is no undo and no grace period. Copies held in the
              operator&rsquo;s backups are removed on that backup&rsquo;s own
              schedule — ask the operator if you need the exact retention
              period.
            </p>
            <DeleteAccountForm />
          </Section>

          <p className="mt-10 text-[11px]">
            <Link
              href="/security"
              className="underline underline-offset-2 hover:text-ink"
            >
              How qqdraw protects your data
            </Link>
          </p>
        </main>

        <SiteFooter
          product={PRODUCT}
          note="Your work stays yours. The export above is the whole of it, in a file that needs nothing from this service."
          inset={false}
          className="mt-auto"
        />
      </div>
    </div>
  );
}
