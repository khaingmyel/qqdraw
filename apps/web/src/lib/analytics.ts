/**
 * Google Analytics, off unless a deployment asks for it.
 *
 * `NEXT_PUBLIC_*` is inlined at build time, so a build without a measurement id
 * ships no tag, sets no cookie and has nothing to ask anybody about: the banner
 * and the switch on /privacy both render nothing. Development, `/local` and any
 * deployment that has not configured analytics stay exactly what they were.
 *
 * Nothing here touches the network until the visitor has answered yes. Consent
 * Mode is not used to load-then-suppress, because "no request to Google until
 * you agree" is what the privacy policy promises, and a suppressed load is
 * still a request.
 */

import { useSyncExternalStore } from "react";

export const GA_MEASUREMENT_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? "";

export const ANALYTICS_CONFIGURED = GA_MEASUREMENT_ID !== "";

export type Consent = "granted" | "denied";

/**
 * The visitor's answer, and the only place it is kept.
 *
 * localStorage rather than a cookie: one browser's preference, never sent to
 * the server, and bumping the version asks everyone again.
 */
const CONSENT_KEY = "qqdraw.analytics.consent.v1";

/** Fired on this tab when the answer changes; the banner and the switch listen. */
const CONSENT_EVENT = "qqdraw:consent";

export function readConsent(): Consent | null {
  try {
    const value = window.localStorage.getItem(CONSENT_KEY);
    return value === "granted" || value === "denied" ? value : null;
  } catch {
    // Private mode, or storage disabled outright. No stored yes is a no.
    return null;
  }
}

export function setConsent(value: Consent): void {
  try {
    window.localStorage.setItem(CONSENT_KEY, value);
  } catch {
    // The answer still applies to this page; it just will not be remembered.
  }

  if (value === "denied") stopMeasurement();

  window.dispatchEvent(new Event(CONSENT_EVENT));
}

export function subscribeConsent(listener: () => void): () => void {
  window.addEventListener(CONSENT_EVENT, listener);
  // Another tab answering the same question is the same answer.
  window.addEventListener("storage", listener);

  return () => {
    window.removeEventListener(CONSENT_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

/**
 * The stored answer, as an external store.
 *
 * Not `useState` plus an effect: reading localStorage in an effect forces a
 * first paint that assumes "unanswered" and then a second that corrects it. The
 * server snapshot is `null` and the browser gets the truth on its first client
 * render, with no mismatch to reconcile.
 */
export function useConsent(): Consent | null {
  return useSyncExternalStore(subscribeConsent, readConsent, () => null);
}

/**
 * Withdrawal has to take effect, not merely stop the next page view.
 *
 * A tag that is already on the page is told to deny storage — Google's own
 * signal, which its enhanced-measurement listeners honour — and the `_ga`
 * cookies are deleted rather than left to expire two years later. The
 * component also stops rendering the tag and stops sending page views, so a
 * withdrawal takes effect without a reload. A script that has already executed
 * cannot be unloaded, which is exactly why the consent signal is sent first.
 */
function stopMeasurement(): void {
  window.gtag?.("consent", "update", {
    analytics_storage: "denied",
    ad_storage: "denied",
  });

  for (const entry of document.cookie.split(";")) {
    const name = entry.split("=")[0]?.trim();
    if (!name || (name !== "_ga" && !name.startsWith("_ga_"))) continue;

    document.cookie = `${name}=; Max-Age=0; path=/`;
    // GA sets host-only cookies by default, but a deployment that configures a
    // cookie domain gets the same deletion.
    document.cookie = `${name}=; Max-Age=0; path=/; domain=${window.location.hostname}`;
  }
}

/**
 * What a page view is allowed to name.
 *
 * A board path carries the board's id and an invite carries its token; both are
 * unguessable, and neither belongs in a third party's report, so they are
 * recorded as their route shape. `/admin` is not measured at all — it is one
 * operator's console, not product usage.
 */
export function measuredPath(pathname: string): string | null {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return null;
  if (pathname.startsWith("/b/")) return "/b/:id";
  if (pathname.startsWith("/invite/")) return "/invite/:token";

  return pathname;
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    /** The queue function the gtag snippet defines; absent until the tag loads. */
    gtag?: (...args: unknown[]) => void;
  }
}
