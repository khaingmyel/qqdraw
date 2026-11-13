/**
 * Builds a dashboard list URL.
 *
 * Filters travel as query params because that is what makes a page shareable
 * and what a plain `<form method="get">` writes for free. `page` is omitted at
 * the first page so `/admin/accounts` stays the canonical empty state.
 */
export function adminListHref(
  basePath: string,
  params: Record<string, string | undefined>,
  page = 1,
): string {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  if (page > 1) search.set("page", String(page));

  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}
