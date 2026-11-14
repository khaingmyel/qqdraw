import type { Metadata } from "next";
import Link from "next/link";
import { acceptInviteAction } from "@/app/actions";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { googleSignInUrl } from "@/lib/api";
import { serverApi } from "@/lib/server-api";
import { currentSession } from "@/lib/session";
import { pageMetadata } from "@/lib/site";

/**
 * Addressed to one mailbox, and the token in the URL is the grant: no snippet,
 * no archive, no index.
 */
export const metadata: Metadata = pageMetadata({
  title: "Invitation — qqdraw",
  description: "An invitation to join a board on qqdraw.",
  index: false,
});

/**
 * An invitation link is the one page in the product that is genuinely for one
 * person: the token says which board, the signed-in email says whether that
 * person is the invitee. Accepting is a POST, never this GET, so a link preview
 * or a crawler cannot consume the invitation.
 */
export const instant = false;

const FAILURES: Record<string, string> = {
  accept: "That invitation could not be accepted just now. Try the link again.",
  invalid: "This invitation is no longer valid. Ask the owner for a new one.",
  account: "This invitation is for a different account.",
  signin: "Sign in again, then accept the invitation.",
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid-surface grid min-h-dvh place-items-center bg-canvas px-6">
      <div className="w-full max-w-md">
        <div className="rounded-panel border border-line bg-surface p-6 shadow-card">
          {children}
        </div>
        <p className="mt-4 text-center font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
          qqdraw · invitation
        </p>
      </div>
    </div>
  );
}

export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;

  const api = await serverApi();
  const invite = await api.getInvite(token);

  if (!invite) {
    return (
      <Shell>
        <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
          Invitation
        </p>
        <h1 className="mt-3 text-xl font-semibold tracking-tight">
          This invitation has expired
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-secondary">
          {error && FAILURES[error]
            ? FAILURES[error]
            : "Links last a few days and stop working once they are used. Ask the owner for a new one."}
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex h-8 items-center rounded-control border border-line px-3 text-xs font-medium transition-colors hover:bg-surface-active"
        >
          Go to qqdraw
        </Link>
      </Shell>
    );
  }

  const { user, methods } = await currentSession();
  const failure = error ? FAILURES[error] : null;

  // Signed out: the invitation survives the sign-in round trip via `next`.
  if (!user) {
    return (
      <Shell>
        <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
          Invitation
        </p>
        <h1 className="mt-3 text-xl font-semibold tracking-tight">
          Join “{invite.boardTitle}”
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-secondary">
          This invitation was sent to{" "}
          <span className="font-mono text-[12px] text-ink">{invite.email}</span>.
          Sign in with that address to join.
        </p>

        {methods.google ? (
          <a
            href={googleSignInUrl(
              undefined,
              `/invite/${encodeURIComponent(token)}`,
            )}
            className="mt-6 flex h-10 w-full items-center justify-center rounded-control border border-line bg-surface text-[13px] font-medium transition-colors hover:border-line-strong hover:bg-surface-subtle"
          >
            Continue with Google
          </a>
        ) : (
          <p className="mt-6 text-[11px] leading-relaxed text-muted">
            Sign-in is not configured on this server.
          </p>
        )}

        {failure ? (
          <p
            role="alert"
            className="mt-4 border-t border-line pt-3 text-[11px] leading-relaxed text-secondary"
          >
            {failure}
          </p>
        ) : null}
      </Shell>
    );
  }

  // Signed in as somebody else: say who, and offer the way out. The comparison
  // happens on the API against the real address; the page only ever sees a
  // masked one, so the token is not also a way to read the invitee's mailbox.
  if (!invite.forYou) {
    return (
      <Shell>
        <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
          Invitation
        </p>
        <h1 className="mt-3 text-xl font-semibold tracking-tight">
          This invitation is for someone else
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-secondary">
          It was sent to{" "}
          <span className="font-mono text-[12px] text-ink">{invite.email}</span>,
          but you are signed in as{" "}
          <span className="font-mono text-[12px] text-ink">{user.email}</span>.
        </p>
        <div className="mt-6 flex items-center gap-3">
          <SignOutButton />
          <a
            href={googleSignInUrl(
              undefined,
              `/invite/${encodeURIComponent(token)}`,
            )}
            className="inline-flex h-7 items-center rounded-control border border-line px-2.5 text-xs font-medium transition-colors hover:bg-surface-active"
          >
            Use another account
          </a>
        </div>
      </Shell>
    );
  }

  // Signed in as the invitee: this is the only action that consumes the link.
  return (
    <Shell>
      <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
        Invitation
      </p>
      <h1 className="mt-3 text-xl font-semibold tracking-tight">
        Join “{invite.boardTitle}”
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-secondary">
        You are signed in as{" "}
        <span className="font-mono text-[12px] text-ink">{user.email}</span>. The
        board opens for its owner and the people they invite.
      </p>

      <form action={acceptInviteAction} className="mt-6">
        <input type="hidden" name="token" value={token} />
        <button
          type="submit"
          className="h-9 w-full rounded-control bg-ink text-xs font-medium text-surface transition-opacity hover:opacity-90"
        >
          Join board
        </button>
      </form>

      {failure ? (
        <p
          role="alert"
          className="mt-4 border-t border-line pt-3 text-[11px] leading-relaxed text-secondary"
        >
          {failure}
        </p>
      ) : null}
    </Shell>
  );
}
