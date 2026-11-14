"use client";

import type { AuthMethods } from "@qqdraw/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, clientApi, googleSignInUrl } from "@/lib/api";
import { GoogleOneTap } from "./google-one-tap";

/**
 * The way in.
 *
 * Not a modal and not a bare form: a wall with one door. The left side says what
 * an account is for, the right side is the only interactive thing on the page.
 * Both providers are driven by `methods`, so a server without Google credentials
 * shows no Google button — never a button that 404s.
 */

const FAILURES: Record<string, string> = {
  denied: "Sign-in was cancelled.",
  state: "That sign-in attempt expired. Try again.",
  code: "Google did not send a sign-in code. Try again.",
  profile: "Google did not return a usable profile. Try again.",
  unverified: "That Google account has no verified email address.",
  "email-in-use": "That email already belongs to a different Google account.",
  google: "Could not reach Google. Try again.",
};

const ACCOUNT_GIVES = [
  {
    term: "A gallery",
    detail: "Every board you own, most recently edited first.",
  },
  {
    term: "An identity",
    detail: "The name and cursor colour the room sees.",
  },
  {
    term: "Live saves",
    detail: "Everything is written to the cloud as you draw.",
  },
];

/**
 * Only a path on this origin may be a return path.
 *
 * The same rule the API applies to its own `next`: a bare host, a scheme, or a
 * scheme-relative `//elsewhere` is not a page here and is dropped.
 */
function returnPath(raw: string | string[] | undefined): string | null {
  if (typeof raw !== "string") return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (raw.length > 512) return null;
  return raw;
}

/** Google's own mark, unchanged: it is the one thing on this page in colour. */
function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function DevForm({
  className = "",
  next,
}: {
  className?: string;
  next?: string | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(formData: FormData) {
    setPending(true);
    setError(null);

    try {
      await clientApi.signInDev({
        email: String(formData.get("email") ?? ""),
        name: String(formData.get("name") ?? ""),
      });
      // The cookie is set by the API response. A caller that named a page wants
      // to be taken there; otherwise refresh re-renders the server components
      // with it, and `pending` stays on until that lands.
      if (next) window.location.assign(next);
      else router.refresh();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not sign in");
      setPending(false);
    }
  }

  return (
    <form action={submit} className={`space-y-2 ${className}`}>
      <label className="block">
        <span className="text-[11px] text-secondary">Email</span>
        <input
          name="email"
          type="email"
          required
          defaultValue="dev@qqdraw.local"
          autoComplete="email"
          className="mt-1 h-8 w-full rounded-control border border-line bg-surface-subtle px-2.5 text-sm outline-none focus-visible:bg-surface"
        />
      </label>
      <label className="block">
        <span className="text-[11px] text-secondary">Display name</span>
        <input
          name="name"
          type="text"
          maxLength={48}
          defaultValue="Dev User"
          autoComplete="name"
          className="mt-1 h-8 w-full rounded-control border border-line bg-surface-subtle px-2.5 text-sm outline-none focus-visible:bg-surface"
        />
      </label>

      <button
        type="submit"
        disabled={pending}
        className="h-8 w-full rounded-control bg-ink px-4 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Continue"}
      </button>

      {error ? (
        <p role="alert" className="text-[11px] text-secondary">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function AuthWall({
  methods,
  reason,
  next,
}: {
  methods: AuthMethods;
  /** `?auth=` from a failed sign-in, forwarded from the server render. */
  reason?: string | null;
  /** `?next=`, where to land once signed in. */
  next?: string | string[] | undefined;
}) {
  const path = returnPath(next);
  useEffect(() => {
    // Take the reason out of the URL after the server has rendered it, so a
    // reload or a share does not replay a stale failure. No state: the message
    // came down with the HTML.
    if (!reason) return;

    const url = new URL(window.location.href);
    url.searchParams.delete("auth");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, [reason]);

  const error = reason ? (FAILURES[reason] ?? FAILURES.google!) : null;

  return (
    <div className="flex flex-1 items-center py-14">
      <div className="grid w-full gap-12 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-16">
        <div className="max-w-lg">
          <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
            Account / none
          </p>

          <h1 className="mt-4 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.05] font-semibold tracking-[-0.03em]">
            Your boards live with your account.
          </h1>

          <p className="mt-5 max-w-[46ch] text-sm leading-relaxed text-secondary">
            Signing in keeps a gallery of the boards you make, and gives you the
            name and colour everyone else in the room sees. Opening a public
            board from a link still needs no account at all.
          </p>

          <dl className="mt-9 border-t border-line">
            {ACCOUNT_GIVES.map((item) => (
              <div
                key={item.term}
                className="flex items-baseline justify-between gap-6 border-b border-line py-3"
              >
                <dt className="shrink-0 text-[13px] font-medium">{item.term}</dt>
                <dd className="max-w-[32ch] text-right text-[12px] leading-relaxed text-secondary">
                  {item.detail}
                </dd>
              </div>
            ))}
          </dl>

          <p className="mt-6 text-[12px] leading-relaxed text-muted">
            Opening a board someone shared?{" "}
            <Link
              href="/"
              className="text-secondary underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink"
            >
              Public links open without signing in
            </Link>
            .
          </p>
        </div>

        <div>
          <div className="rounded-panel border border-line bg-surface p-5 shadow-card">
            <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
              Sign in
            </p>

            {methods.google && methods.googleClientId ? (
              <GoogleOneTap clientId={methods.googleClientId} next={path} />
            ) : null}

            {methods.google ? (
              <a
                href={googleSignInUrl(undefined, path ?? undefined)}
                className="mt-3 flex h-10 w-full items-center justify-center gap-2.5 rounded-control border border-line bg-surface text-[13px] font-medium transition-colors hover:border-line-strong hover:bg-surface-subtle"
              >
                <GoogleMark />
                Continue with Google
              </a>
            ) : null}

            {methods.google && methods.dev ? (
              <div className="my-4 flex items-center gap-3 font-mono text-[10px] text-muted">
                <span className="h-px flex-1 bg-line" />
                or
                <span className="h-px flex-1 bg-line" />
              </div>
            ) : null}

            {methods.dev ? (
              methods.google ? (
                <details className="group">
                  <summary className="cursor-pointer list-none text-[11px] text-secondary underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
                    Use the development sign-in
                  </summary>
                  <DevForm className="mt-3" next={path} />
                </details>
              ) : (
                <div>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    Google sign-in is not configured on this server. Use the
                    development form.
                  </p>
                  <DevForm className="mt-3" next={path} />
                </div>
              )
            ) : null}

            {!methods.google && !methods.dev ? (
              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                Sign-in is not configured on this server yet.
              </p>
            ) : null}

            {error ? (
              <p
                role="alert"
                className="mt-4 border-t border-line pt-3 text-[11px] leading-relaxed text-secondary"
              >
                {error}
              </p>
            ) : null}

            <p className="mt-4 border-t border-line pt-3 text-[10px] leading-relaxed text-muted">
              Free while it is being built. No card, no trial clock.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
