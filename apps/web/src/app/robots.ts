import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/**
 * The origin's robots policy.
 *
 * Surfaces that need a session or a link are disallowed as well as `noindex`ed:
 * the meta tag keeps a page out of an index, and this keeps a crawler from
 * spending its budget on requests that answer with a sign-in wall.
 *
 * NOTE: this deployment currently has Cloudflare's managed `robots.txt`
 * answering at the edge, so this file is what the origin serves, not what a
 * crawler necessarily sees. Either turn that feature off for the zone, or mirror
 * these rules there — see docs/deploy.md.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/boards", "/b/", "/invite/"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
