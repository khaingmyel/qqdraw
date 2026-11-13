import { Suspense } from "react";
import { AccountMenu } from "@/components/auth/account-menu";
import { SignInPanel } from "@/components/auth/sign-in-panel";
import { CreateBoardForm } from "@/components/gallery/create-board-form";
import { BoardGrid } from "@/components/gallery/board-grid";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { currentSession } from "@/lib/session";
import { serverApi } from "@/lib/server-api";

/**
 * Everything on this page depends on who is asking, so it lives behind one
 * Suspense boundary: the shell (brand, footer) is static, the workspace streams.
 */
async function Workspace() {
  const { user, methods } = await currentSession();

  if (!user) {
    return (
      <>
        <Hero />
        <SignInPanel methods={methods} />
      </>
    );
  }

  // Scoped to the caller: the API refuses this without a session, and returns
  // only the boards this account owns.
  const api = await serverApi();
  const boards = await api.listBoards();

  return (
    <>
      <Hero />
      <CreateBoardForm />

      <section className="mt-12">
        <div className="mb-4 flex items-baseline justify-between border-b border-line pb-2">
          <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
            Your boards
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

function Hero() {
  return (
    <section className="max-w-xl pt-12">
      <h1 className="text-3xl leading-tight font-semibold tracking-tight">
        qqdraw
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-secondary">
        A shared mood board. Pin references, screenshots and scribbles to a
        canvas, and watch everyone&rsquo;s cursors move in realtime.
      </p>
    </section>
  );
}

function WorkspaceSkeleton() {
  return (
    <section className="max-w-xl pt-12" aria-hidden="true">
      <div className="h-8 w-32 rounded-card bg-surface-active" />
      <div className="mt-3 h-4 w-64 rounded-card bg-surface-subtle" />
    </section>
  );
}

export default function HomePage() {
  return (
    <div className="grid-surface min-h-dvh bg-canvas">
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-5 pb-10 sm:px-8">
        <header className="flex h-10 items-center justify-between border-b border-line">
          <div className="flex items-center gap-2 text-xs text-secondary">
            <span className="grid size-4 place-items-center rounded-card bg-ink text-[10px] font-medium text-surface">
              Q
            </span>
            <span>Workspace</span>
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
          <Workspace />
        </Suspense>

        <footer className="mt-auto border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
          Boards are private to your account. Anyone with a link can join and
          edit; everything is saved to Postgres as you draw.
        </footer>
      </div>
    </div>
  );
}
