import { describe, expect, test } from "bun:test";
import { pageMetadata, SITE_NAME, SITE_URL } from "./site";

describe("SITE_URL", () => {
  test("is a bare origin with no trailing slash", () => {
    expect(SITE_URL.startsWith("http")).toBe(true);
    expect(SITE_URL.endsWith("/")).toBe(false);
  });
});

describe("pageMetadata", () => {
  test("carries the title, description and a large share card", () => {
    const meta = pageMetadata({ title: "Boards", description: "Your boards." });

    expect(meta.title).toBe("Boards");
    expect(meta.description).toBe("Your boards.");
    expect(meta.openGraph?.siteName).toBe(SITE_NAME);
    expect((meta.twitter as { card?: string } | undefined)?.card).toBe(
      "summary_large_image",
    );
  });

  test("a path adds a canonical and an og:url", () => {
    const meta = pageMetadata({
      title: "Boards",
      description: "Your boards.",
      path: "/boards",
    });

    expect(meta.alternates?.canonical).toBe(`${SITE_URL}/boards`);
    expect(meta.openGraph?.url).toBe(`${SITE_URL}/boards`);
  });

  test("no path means no canonical", () => {
    const meta = pageMetadata({ title: "Boards", description: "Your boards." });
    expect(meta.alternates?.canonical).toBeUndefined();
  });

  test("index is on by default and off only when asked", () => {
    const open = pageMetadata({ title: "T", description: "D" });
    expect(open.robots).toBeUndefined();

    const closed = pageMetadata({
      title: "T",
      description: "D",
      index: false,
    });
    expect(closed.robots).toMatchObject({ index: false, follow: false });
    // A page that should not be indexed has no canonical to advertise either.
    expect(closed.alternates?.canonical).toBeUndefined();
  });
});
