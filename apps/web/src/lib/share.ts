/**
 * Getting a link out of the page and into another app.
 *
 * The clipboard only gets a link as far as the next paste. A phone's share
 * sheet gets it straight into Messages, Mail, Slack, or whatever else is
 * installed, and `navigator.share` is how the web opens that sheet. Desktop
 * browsers mostly do not have one, so the clipboard stays as the fallback.
 */

export type ShareResult = "shared" | "copied" | "dismissed" | "manual";

/**
 * Hands the link to the share sheet, or copies it when there is no sheet.
 *
 * Call this straight from the click handler: Safari only opens the sheet while
 * the user gesture is still live, so awaiting anything first loses it.
 *
 * The four outcomes are told apart because the caller says something different
 * for each: "dismissed" means the sheet opened and the user closed it, so
 * copying behind their back would be wrong; "manual" means both routes failed
 * and the link has to be shown for a hand copy.
 */
export async function shareLink({
  url,
  title,
}: {
  url: string;
  title?: string;
}): Promise<ShareResult> {
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function"
  ) {
    try {
      await navigator.share({ url, title });
      return "shared";
    } catch (error) {
      // Every engine reports a closed sheet as AbortError, but not all of them
      // as a DOMException — match the name, not the class.
      if (error instanceof Error && error.name === "AbortError") {
        return "dismissed";
      }
      // Some browsers expose share() but refuse this particular call — no
      // share targets, or a webview that blocks it. The clipboard still works,
      // so fall through rather than reporting a failure.
    }
  }

  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "manual";
  }
}
