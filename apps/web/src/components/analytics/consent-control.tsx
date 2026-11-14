"use client";

import {
  ANALYTICS_CONFIGURED,
  setConsent,
  useConsent,
} from "@/lib/analytics";

/**
 * The same switch the banner offers, where the policy explains it.
 *
 * A consent that can only be given is not much of one, so the answer given to
 * the banner can be read back and reversed here — which is also why this lives
 * on the page that promises it.
 *
 * Only `div`, `span` and `button` are used: the legal body styles `p`, `a` and
 * `li` by descendant rule, and a class on those would lose to it.
 */
export function ConsentControl() {
  // An unconfigured deployment has no analytics to turn on or off, and saying
  // so is more useful than a dead switch.
  if (!ANALYTICS_CONFIGURED) {
    return (
      <div className="mt-3 rounded-panel border border-line bg-surface-subtle px-3 py-2.5 text-[12px] text-secondary">
        Analytics is not enabled on this deployment.
      </div>
    );
  }

  return <Control />;
}

function Control() {
  const choice = useConsent();

  const state =
    choice === "granted"
      ? "allowed"
      : choice === "denied"
        ? "off"
        : "not answered";

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-line bg-surface-subtle px-3 py-2.5">
      <div className="min-w-0">
        <span className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
          Analytics
        </span>
        <div className="mt-0.5 text-[12px] text-ink">{state}</div>
        <div className="mt-0.5 text-[11px] text-muted">
          {choice === "granted"
            ? "Page views are being measured on this browser."
            : "No analytics script is loaded on this browser."}
        </div>
      </div>

      <button
        type="button"
        onClick={() => setConsent(choice === "granted" ? "denied" : "granted")}
        className={
          choice === "granted"
            ? "h-7 shrink-0 rounded-control border border-line px-2.5 text-[11px] font-medium text-secondary transition-colors hover:border-line-strong hover:text-ink"
            : "h-7 shrink-0 rounded-control bg-ink px-2.5 text-[11px] font-medium text-surface transition-opacity hover:opacity-90"
        }
      >
        {choice === "granted" ? "Turn off" : "Allow analytics"}
      </button>
    </div>
  );
}
