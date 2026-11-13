"use client";

import type { AuthMethods } from "@qqdraw/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/api";

/**
 * Sign-in.
 *
 * Phase 0 shows the development form, and only when the server advertises it in
 * `/api/auth/me` — in production the route does not exist and this renders the
 * "not configured" line instead, so there is never a form that cannot work.
 * Phase 1 adds a Google button here; the panel itself does not change.
 */
export function SignInPanel({ methods }: { methods: AuthMethods }) {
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
      // The cookie is set by the API response; refresh re-renders the server
      // components with it. `pending` stays on until that lands.
      router.refresh();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not sign in");
      setPending(false);
    }
  }

  return (
    <section className="mt-8 max-w-md rounded-control border border-line bg-surface p-4 shadow-card">
      <h2 className="text-sm font-medium">Sign in</h2>
      <p className="mt-1.5 text-xs leading-relaxed text-secondary">
        Boards belong to an account. Sign in to see yours and create new ones —
        anyone with a board link can still join and draw.
      </p>

      {methods.dev ? (
        <form action={submit} className="mt-4 space-y-2">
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
            className="h-8 rounded-control bg-ink px-4 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {pending ? "Signing in…" : "Continue"}
          </button>

          {error ? (
            <p role="alert" className="text-[11px] text-secondary">
              {error}
            </p>
          ) : null}

          <p className="pt-1 text-[11px] leading-relaxed text-muted">
            Development sign-in, no password. Google sign-in lands in the next
            release.
          </p>
        </form>
      ) : (
        <p className="mt-4 text-[11px] leading-relaxed text-muted">
          Sign-in is not configured on this server yet.
        </p>
      )}
    </section>
  );
}
