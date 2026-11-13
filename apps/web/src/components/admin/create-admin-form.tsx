"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ApiError, clientApi } from "@/lib/api";

/**
 * Adds an administrator.
 *
 * Client-side rather than a Server Action so a duplicate username can be shown
 * inline (the API answers 409) without a round trip through the URL. The admin
 * cookie rides along, exactly as it does for the sign-in form.
 */
export function CreateAdminForm() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(formData: FormData) {
    setPending(true);
    setError(null);
    setNotice(null);

    try {
      await clientApi.createAdmin({
        username: String(formData.get("username") ?? ""),
        password: String(formData.get("password") ?? ""),
      });
      formRef.current?.reset();
      setNotice("Administrator created.");
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : "Could not create the administrator",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-4">
      <form
        ref={formRef}
        action={submit}
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
      >
        <label className="block sm:flex-1">
          <span className="text-[11px] text-secondary">Username</span>
          <input
            name="username"
            required
            minLength={3}
            maxLength={64}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="mt-1 h-8 w-full rounded-control border border-line bg-surface-subtle px-2.5 font-mono text-sm outline-none focus-visible:bg-surface"
          />
        </label>

        <label className="block sm:flex-1">
          <span className="text-[11px] text-secondary">Password</span>
          <input
            name="password"
            type="password"
            required
            minLength={8}
            maxLength={200}
            autoComplete="new-password"
            className="mt-1 h-8 w-full rounded-control border border-line bg-surface-subtle px-2.5 text-sm outline-none focus-visible:bg-surface"
          />
        </label>

        <button
          type="submit"
          disabled={pending}
          className="h-8 shrink-0 rounded-control bg-ink px-4 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {pending ? "Adding…" : "Add administrator"}
        </button>
      </form>

      {error ? (
        <p role="alert" className="mt-2 text-[11px] text-secondary">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mt-2 text-[11px] text-secondary">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
