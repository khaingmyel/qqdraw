import type { Metadata } from "next";

/**
 * What a crawler, a link preview and an assistant are told about this site.
 *
 * One module because the origin appears in a canonical, an `og:url`, a sitemap
 * and a robots file, and four copies of a string is four chances to disagree.
 *
 * `NEXT_PUBLIC_SITE_URL` wins when a deployment sets it; otherwise the public
 * API origin is used, which is correct here by design — the web app and the API
 * share one host so the session cookie stays same-origin (see docs/saas.md §5).
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "http://localhost:3000"
).replace(/\/+$/, "");

export const SITE_NAME = "qqdraw";

export const SITE_TITLE = "qqdraw — a shared mood board";

export const SITE_DESCRIPTION =
  "A multiplayer mood board for collecting references, screenshots and scribbles together, in realtime.";

/**
 * Where legal and data requests go.
 *
 * One address for the whole site: a policy that names nobody to write to is a
 * policy you cannot use. Deployments override `NEXT_PUBLIC_CONTACT_EMAIL`.
 */
export const CONTACT_EMAIL =
  process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? "privacy@example.com";

/**
 * A screenshot of the home page, not a drawn card: what a shared link shows
 * should be the thing the link opens.
 */
const OG_IMAGE = {
  url: `${SITE_URL}/og.png`,
  width: 1200,
  height: 630,
  type: "image/png",
  alt: "qqdraw's home page: “Pin it once. Everyone sees it.” beside a board with two people's cursors on it.",
};

/**
 * The full metadata for one page.
 *
 * Written out rather than inherited, because Next replaces `openGraph` and
 * `robots` wholesale when a page declares them — half-inherited tags are how a
 * site ends up with a canonical that points at the home page from every route.
 *
 * `index: false` is for surfaces that are reachable only by being signed in or
 * by holding a link; a crawler has no business there, and `path` is omitted for
 * them because a canonical is for pages that want to be one.
 */
export function pageMetadata(input: {
  title: string;
  description: string;
  /** Canonical path on this origin, e.g. `/` or `/boards`. */
  path?: string;
  index?: boolean;
}): Metadata {
  const index = input.index ?? true;
  const url = input.path ? `${SITE_URL}${input.path}` : undefined;

  return {
    title: input.title,
    description: input.description,
    ...(url ? { alternates: { canonical: url } } : {}),
    ...(index ? {} : { robots: { index: false, follow: false } }),
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      title: input.title,
      description: input.description,
      ...(url ? { url } : {}),
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description: input.description,
      images: [OG_IMAGE.url],
    },
  };
}
