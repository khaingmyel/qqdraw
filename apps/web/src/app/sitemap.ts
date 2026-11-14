import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/**
 * One URL, because one URL is the whole public site.
 *
 * A board needs its link to be useful and the gallery needs a session, so
 * listing either would advertise pages that answer 404 or a sign-in wall.
 * `lastModified` is omitted on purpose: a timestamp that moves on every deploy
 * tells a crawler the page changed when nothing did.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: `${SITE_URL}/`,
      changeFrequency: "weekly",
      priority: 1,
    },
  ];
}
