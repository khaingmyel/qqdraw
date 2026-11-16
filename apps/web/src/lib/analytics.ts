/**
 * Google Analytics, compiled in only when a deployment asks for it.
 *
 * `NEXT_PUBLIC_*` is inlined at build time, so a build without a measurement id
 * ships no tag, sets no cookie and records nothing. Development and any
 * deployment that has not configured analytics stay exactly what they were.
 *
 * There is no prompt. The operator's decision — disclosed in the terms and the
 * privacy policy — is that a configured deployment measures page usage for
 * everyone who loads it.
 */

export const GA_MEASUREMENT_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? "";

export const ANALYTICS_CONFIGURED = GA_MEASUREMENT_ID !== "";

/**
 * The routes a page view may name.
 *
 * An allow list, not a sanitiser, and that is the point: gtag reports
 * `document.location` itself — on load and on every client-side step — and a
 * `page_location` override does not reach the hits it raises. A board is named
 * by its id and an invitation by its token, the secrets that make them
 * reachable, so those routes are not measured at all: no tag, no cookie, no
 * request. `/admin` is one operator's console, not product usage, and is left
 * out for the same reason.
 *
 * Anything not named here is unmeasured by default, so a route added later is
 * private until someone decides otherwise.
 */
const MEASURED_ROUTES = new Set([
  "/",
  "/account",
  "/boards",
  "/local",
  "/privacy",
  "/security",
  "/terms",
]);

export function isMeasured(pathname: string): boolean {
  return MEASURED_ROUTES.has(pathname);
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    /** The queue function the gtag snippet defines; absent until the tag loads. */
    gtag?: (...args: unknown[]) => void;
    /** GA4's own opt-out switch, read before a hit is sent. */
    [key: `ga-disable-${string}`]: boolean | undefined;
  }
}
