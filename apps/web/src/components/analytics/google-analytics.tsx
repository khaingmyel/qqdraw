"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";
import { useEffect, useState } from "react";

import {
  ANALYTICS_CONFIGURED,
  GA_MEASUREMENT_ID,
  measuredPath,
  useConsent,
} from "@/lib/analytics";

/**
 * The tag itself — and only after the visitor has said yes.
 *
 * The id is read at build time, so an unconfigured build renders nothing at all
 * rather than a script tag pointed at an empty id. Both components are split so
 * the hooks below are never called conditionally.
 */
export function GoogleAnalytics() {
  if (!ANALYTICS_CONFIGURED) return null;

  return <Measured id={GA_MEASUREMENT_ID} />;
}

function Measured({ id }: { id: string }) {
  const pathname = usePathname();
  const consent = useConsent();
  // The tag calls back when it has loaded, so a page view is never queued at a
  // queue that does not exist yet.
  const [loaded, setLoaded] = useState(false);

  const path = measuredPath(pathname ?? "/");

  /**
   * Page views are sent by hand. The app changes routes without a document
   * load, so `send_page_view: false` on the config is what stops the first one
   * being counted twice; this effect covers the first and every route after it,
   * and does nothing for paths `measuredPath` refuses.
   */
  useEffect(() => {
    if (consent !== "granted" || !loaded || !path) return;

    window.gtag?.("event", "page_view", { page_path: path });
  }, [consent, loaded, path]);

  if (consent !== "granted") return null;

  return (
    <Script
      id="ga-loader"
      strategy="afterInteractive"
      src={`https://www.googletagmanager.com/gtag/js?id=${id}`}
      onLoad={() => {
        window.dataLayer = window.dataLayer ?? [];
        window.gtag =
          window.gtag ??
          function gtag(...args: unknown[]) {
            window.dataLayer?.push(args);
          };

        window.gtag("js", new Date());
        window.gtag("consent", "default", {
          // Analytics only. qqdraw runs no ads, so the advertising signals are
          // denied outright rather than merely unused.
          analytics_storage: "granted",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
        });
        window.gtag("config", id, {
          send_page_view: false,
          allow_google_signals: false,
          allow_ad_personalization_signals: false,
        });

        setLoaded(true);
      }}
    />
  );
}
