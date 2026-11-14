import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/**
 * The public site: one marketing page and the documents that do not need a
 * session to be useful. A board needs its link to be useful and the gallery
 * needs a session, so listing either would advertise pages that answer 404 or a
 * sign-in wall. `lastModified` is omitted on purpose: a timestamp that moves on
 * every deploy tells a crawler the page changed when nothing did.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: `${SITE_URL}/`,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: `${SITE_URL}/privacy`,
      changeFrequency: "yearly",
      priority: 0.3,
    },
    {
      url: `${SITE_URL}/security`,
      changeFrequency: "yearly",
      priority: 0.3,
    },
    {
      url: `${SITE_URL}/terms`,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];
}
