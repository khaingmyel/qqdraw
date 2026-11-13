"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/api";

/**
 * The administrator door.
 *
 * Visually the same wall as `/boards` (one panel, one door) but a different
 * account: this form is not linked to Google or to any user. `available` comes
 * from the server, so a deployment with no seeded admin explains how to create
 * one instead of rejecting every attempt with "invalid credentials".
 */

function SignInForm() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(formData: FormData) {
    setPending(true);
    setError(null);

    try {
      await clientApi.adminSignIn({
        username: String(formData.get("username") ?? ""),
        password: String(formData.get("password") ?? ""),
      });
      // The cookie was set by the API response; refresh re-renders the server
      // components with it. `pending` stays on until that lands.
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof ApiError ? cause.message : "Could not sign in",
      );
      setPending(false);
    }
  }

  return (
    <form action={submit} className="mt-3 space-y-2">
      <label className="block">
        <span className="text-[11px] text-secondary">Username</span>
        <input
          name="username"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          className="mt-1 h-9 w-full rounded-control border border-line bg-surface-subtle px-2.5 font-mono text-sm outline-none focus-visible:bg-surface"
        />
      </label>

      <label className="block">
        <span className="text-[11px] text-secondary">Password</span>
        <input
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className="mt-1 h-9 w-full rounded-control border border-line bg-surface-subtle px-2.5 text-sm outline-none focus-visible:bg-surface"
        />
      </label>

      <button
        type="submit"
        disabled={pending}
        className="h-9 w-full rounded-control bg-ink px-4 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>

      {error ? (
        <p role="alert" className="text-[11px] leading-relaxed text-secondary">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function AdminSignIn({ available }: { available: boolean }) {
  return (
    <div className="flex flex-1 items-center py-14">
      <div className="grid w-full gap-12 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-16">
        <div className="max-w-lg">
          <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
            Platform / restricted
          </p>

          <h1 className="mt-4 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.05] font-semibold tracking-[-0.03em]">
            Administration.
          </h1>

          <p className="mt-5 max-w-[46ch] text-sm leading-relaxed text-secondary">
            This surface moderates every account and board on the platform.
            Administrators are provisioned from the server environment or added
            by another administrator — there is no sign-up here.
          </p>

          <dl className="mt-9 border-t border-line">
            <div className="flex items-baseline justify-between gap-6 border-b border-line py-3">
              <dt className="shrink-0 text-[13px] font-medium">Accounts</dt>
              <dd className="max-w-[32ch] text-right text-[12px] leading-relaxed text-secondary">
                Who has signed in, and what they own.
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-6 border-b border-line py-3">
              <dt className="shrink-0 text-[13px] font-medium">Boards</dt>
              <dd className="max-w-[32ch] text-right text-[12px] leading-relaxed text-secondary">
                Every board across the platform, with moderation.
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-6 border-b border-line py-3">
              <dt className="shrink-0 text-[13px] font-medium">Access</dt>
              <dd className="max-w-[32ch] text-right text-[12px] leading-relaxed text-secondary">
                Who else may administer this surface.
              </dd>
            </div>
          </dl>

          <p className="mt-6 text-[12px] leading-relaxed text-muted">
            Looking for your boards?{" "}
            <Link
              href="/boards"
              className="text-secondary underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink"
            >
              Back to qqdraw
            </Link>
            .
          </p>
        </div>

        <div>
          <div className="rounded-panel border border-line bg-surface p-5 shadow-card">
            <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
              Administrator sign in
            </p>

            {available ? (
              <SignInForm />
            ) : (
              <div className="mt-3 space-y-2 text-[11px] leading-relaxed text-secondary">
                <p>Platform administration is not configured on this server.</p>
                <p className="text-muted">
                  Set <code className="font-mono">PLATFORM_ADMIN_USERNAME</code>{" "}
                  and <code className="font-mono">PLATFORM_ADMIN_PASSWORD</code>{" "}
                  in the root <code className="font-mono">.env</code>, apply
                  migrations, then restart or run{" "}
                  <code className="font-mono">bun run admin:seed</code>.
                </p>
              </div>
            )}

            <p className="mt-4 border-t border-line pt-3 text-[10px] leading-relaxed text-muted">
              Administrator sessions are separate from board accounts and expire
              on their own.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
