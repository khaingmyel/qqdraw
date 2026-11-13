"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { clientApi } from "@/lib/api";

/** Revokes the session, then re-renders so the server sees a signed-out user. */
export function SignOutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  return (
    <button
      type="button"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        try {
          await clientApi.signOut();
          router.refresh();
        } finally {
          setPending(false);
        }
      }}
      className="h-7 rounded-control px-2 text-xs text-secondary transition-colors hover:bg-surface-active hover:text-ink disabled:opacity-60"
    >
      {pending ? "Signing out…" : "Sign out"}
    </button>
  );
}
