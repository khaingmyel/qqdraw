import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccountMenu } from "@/components/auth/account-menu";
import { AuthWall } from "@/components/auth/auth-wall";
import { BoardGrid, BoardGridSkeleton } from "@/components/gallery/board-grid";
import { CreateBoardForm } from "@/components/gallery/create-board-form";
import { Skeleton } from "@/components/skeleton";
import { SiteFooter, type FooterLink } from "@/components/site-footer";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { currentSession } from "@/lib/session";
import { serverApi } from "@/lib/server-api";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Boards — qqdraw",
  description: "Your boards. Create one, or open a board someone sent you.",
  // A gallery needs a session to exist at all.
  index: false,
});

/** No link back to this page; the footer is read here, not navigated to. */
const PRODUCT: readonly FooterLink[] = [
  { href: "/", label: "About qqdraw" },
  { href: "/local", label: "Draw without an account" },
];

/**
 * Everything on this page depends on who is asking, so it lives behind one
 * Suspense boundary: the shell is static, the workspace streams. `searchParams`
 * is a promise for the same reason — awaiting it here keeps the shell static.
 */
async function Workspace({
  searchParams,
}: {
  searchParams: PageProps<"/boards">["searchParams"];
}) {
  const { user, methods } = await currentSession();

  if (!user) {
    // The whole page is the wall: one door, and the reasoning beside it. A
    // failed sign-in arrives as `?auth=<reason>` and is rendered, not stored.
    // `?next=` names the page to land on afterwards, so a caller that needs an
    // account (keeping a local board) comes back to where it was.
    const { auth, next } = await searchParams;
    return (
      <AuthWall
        methods={methods}
        reason={typeof auth === "string" ? auth : null}
        next={next}
      />
    );
  }

  // Scoped to the caller: the API refuses this without a session, and returns
  // only the boards this account owns.
  const api = await serverApi();
  const boards = await api.listBoards();

  return (
    <>
      <Intro
        title="Your boards"
        body="Boards belong to your account. New boards are private: only you and the people you invite can open them. Making one public puts it behind its link instead."
      />

      <CreateBoardForm />

      <section className="mt-12">
        <div className="mb-4 flex items-baseline justify-between border-b border-line pb-2">
          <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
            Gallery
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-muted">
            saved live
          </span>
        </div>

        <BoardGrid boards={boards} />
      </section>
    </>
  );
}

function Intro({ title, body }: { title: string; body: string }) {
  return (
    <section className="max-w-xl pt-12">
      <h1 className="text-2xl leading-tight font-semibold tracking-tight">
        {title}
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-secondary">{body}</p>
    </section>
  );
}

function WorkspaceSkeleton() {
  return (
    <>
      <p className="sr-only" role="status">
        Loading your boards
      </p>

      <div aria-hidden="true">
        <section className="max-w-xl pt-12">
          <Skeleton className="h-7 w-40 rounded-card" />
          <div className="mt-3 space-y-1.5">
            <Skeleton className="h-4 w-full rounded-card" />
            <Skeleton className="h-4 w-5/6 rounded-card" />
          </div>
        </section>

        <div className="mt-8 flex flex-col gap-1.5 rounded-control border border-line bg-surface p-1.5 shadow-card sm:flex-row sm:items-center">
          <Skeleton className="h-8 min-w-0 flex-1 rounded-control" />
          <Skeleton className="h-8 w-24 rounded-control" />
        </div>

        <section className="mt-12">
          <div className="mb-4 flex items-baseline justify-between border-b border-line pb-2">
            <Skeleton className="h-2.5 w-16 rounded-card" />
            <Skeleton className="h-2.5 w-16 rounded-card" />
          </div>

          <BoardGridSkeleton />
        </section>
      </div>
    </>
  );
}

export default function BoardsPage({ searchParams }: PageProps<"/boards">) {
  return (
    <div className="grid-surface min-h-dvh bg-canvas">
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-5 sm:px-8">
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
            <span className="font-medium text-ink">Boards</span>
          </div>

          <div className="flex items-center gap-3">
            <Suspense fallback={null}>
              <AccountMenu />
            </Suspense>
            <ThemeToggle />
          </div>
        </header>

        <Suspense fallback={<WorkspaceSkeleton />}>
          <Workspace searchParams={searchParams} />
        </Suspense>

        <SiteFooter
          product={PRODUCT}
          note="New boards are private. A public board opens for anyone with the link; private boards stay with you and your invited members."
          inset={false}
          className="mt-auto"
        />
      </div>
    </div>
  );
}
