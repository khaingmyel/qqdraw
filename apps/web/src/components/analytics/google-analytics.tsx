"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import {
  ANALYTICS_CONFIGURED,
  GA_MEASUREMENT_ID,
  isMeasured,
} from "@/lib/analytics";

/**
 * The tag, mounted only on the routes it may measure.
 *
 * A build with no measurement id renders nothing at all: no library, no cookie,
 * no request. Where one was compiled in, `isMeasured` decides per route, and a
 * route it does not name — a board, an invitation, the admin console — never
 * loads the tag in the first place.
 */
export function GoogleAnalytics() {
  if (!ANALYTICS_CONFIGURED) return null;

  return <Measured id={GA_MEASUREMENT_ID} />;
}

let prepared = false;

/**
 * Queue a command for gtag.js.
 *
 * The entry has to be an `arguments` object: gtag.js recognises commands by
 * `[object Arguments]` (or an own `callee`) and silently skips anything else.
 * The array a rest parameter would produce looks equivalent and is dropped
 * without an error, which is a tag that loads, reports nothing, and gives no
 * clue why.
 */
function queue(dataLayer: unknown[]) {
  return function gtag() {
    // A rest parameter is the one thing that cannot be used here; see above.
    // eslint-disable-next-line prefer-rest-params
    dataLayer.push(arguments);
  };
}

function Measured({ id }: { id: string }) {
  const measured = isMeasured(usePathname() ?? "/");

  /**
   * The snippet, in the only order that works: the commands are queued first,
   * and the library is fetched afterwards.
   *
   * gtag.js reads `dataLayer` once, as it executes, and only then builds the
   * container that sends hits. A tag whose commands are pushed after that read
   * — from an effect that runs beside the loader rather than before it — loads,
   * reports nothing, and looks broken, because nothing ever told it what to
   * send. Ordering is guaranteed here by doing both in this effect, in sequence.
   *
   * The page views are Google's own: one on load, one for each client-side step
   * through `history`. Sending ours as well would count every route twice and
   * would not be the address in the report anyway, since gtag raises those hits
   * from `document.location`. Measuring is therefore a matter of where the tag
   * is allowed to run, which is what `isMeasured` decides.
   */
  useEffect(() => {
    if (!measured) {
      // A client-side step into a route that must not be measured. The library
      // cannot be unloaded once fetched, but gtag drops the hits of a
      // measurement id whose opt-out flag is set.
      window[`ga-disable-${id}`] = true;
      return;
    }

    window[`ga-disable-${id}`] = false;

    const dataLayer = (window.dataLayer = window.dataLayer ?? []);
    const gtag = (window.gtag = window.gtag ?? queue(dataLayer));

    if (prepared) return;
    prepared = true;

    gtag("js", new Date());
    gtag("consent", "default", {
      // Analytics only. qqdraw runs no ads, so the advertising signals are
      // denied outright rather than merely unused.
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    gtag("config", id, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });

    loadTag(id);
  }, [id, measured]);

  return null;
}

/**
 * Fetch gtag.js, once per document, with the queue already in place.
 *
 * `next/script` is not used for this: its `afterInteractive` loader is injected
 * while the page hydrates, so it can execute before the effect above has pushed
 * anything, which is precisely the failure this function exists to avoid.
 */
function loadTag(id: string) {
  const src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
  if (document.querySelector(`script[src="${src}"]`)) return;

  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  document.head.append(script);
}
