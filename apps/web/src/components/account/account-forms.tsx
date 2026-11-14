"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import {
  deleteAccountAction,
  signOutEverywhereAction,
} from "@/app/account/actions";

function PendingButton({
  label,
  pendingLabel,
  variant = "quiet",
  disabled = false,
}: {
  label: string;
  pendingLabel: string;
  variant?: "quiet" | "danger";
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();

  const style =
    variant === "danger"
      ? "border border-line-strong text-ink hover:bg-surface-active"
      : "border border-line text-secondary hover:bg-surface-active hover:text-ink";

  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className={`inline-flex h-8 items-center rounded-control px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${style}`}
    >
      {pending ? pendingLabel : label}
    </button>
  );
}

export function SignOutEverywhereForm() {
  return (
    <form action={signOutEverywhereAction}>
      <PendingButton label="Sign out everywhere" pendingLabel="Signing out…" />
    </form>
  );
}

/**
 * Deleting an account is the one action here that cannot be undone, so the
 * button stays disabled until the word is typed. The sentence above it says what
 * goes, not just that something will.
 */
export function DeleteAccountForm() {
  const [confirmation, setConfirmation] = useState("");
  const matches = confirmation.trim().toLowerCase() === "delete";

  return (
    <form action={deleteAccountAction} className="mt-3 flex flex-col gap-2">
      <label htmlFor="delete-confirm" className="text-xs text-secondary">
        Type <span className="font-mono text-ink">delete</span> to confirm
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="delete-confirm"
          name="confirm"
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          className="h-8 w-40 rounded-control border border-line bg-surface px-2.5 font-mono text-xs outline-none focus-visible:border-line-strong"
        />
        <PendingButton
          label="Delete my account"
          pendingLabel="Deleting…"
          variant="danger"
          disabled={!matches}
        />
      </div>
    </form>
  );
}
