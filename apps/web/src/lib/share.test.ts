import { afterEach, describe, expect, test } from "bun:test";
import { shareLink } from "./share";

/**
 * `navigator` is a host global, so a test installs a stand-in and puts the
 * original back. Bun's own navigator may be non-writable, hence the
 * `defineProperty` first and the plain assignment as a fallback.
 */
const originalDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);

function setNavigator(nav: unknown): void {
  try {
    Object.defineProperty(globalThis, "navigator", {
      value: nav,
      configurable: true,
      writable: true,
    });
  } catch {
    (globalThis as { navigator?: unknown }).navigator = nav;
  }
}

afterEach(() => {
  if (originalDescriptor) {
    Object.defineProperty(globalThis, "navigator", originalDescriptor);
  } else {
    delete (globalThis as { navigator?: unknown }).navigator;
  }
});

/** A rejected promise carrying the `name` the code matches on. */
function rejection(name: string): Promise<never> {
  const error = new Error(name);
  error.name = name;
  return Promise.reject(error);
}

describe("shareLink", () => {
  test("a working share sheet reports 'shared' and passes the link through", async () => {
    const calls: unknown[] = [];
    setNavigator({
      share: async (data: unknown) => {
        calls.push(data);
      },
    });

    expect(await shareLink({ url: "https://x/1", title: "One" })).toBe(
      "shared",
    );
    expect(calls).toEqual([{ url: "https://x/1", title: "One" }]);
  });

  test("closing the sheet is 'dismissed', not a quiet copy", async () => {
    let copied = false;
    setNavigator({
      share: () => rejection("AbortError"),
      clipboard: {
        writeText: async () => {
          copied = true;
        },
      },
    });

    expect(await shareLink({ url: "https://x/1" })).toBe("dismissed");
    expect(copied).toBe(false);
  });

  test("a share that fails for another reason falls back to the clipboard", async () => {
    setNavigator({
      share: () => rejection("NotAllowedError"),
      clipboard: { writeText: async () => {} },
    });

    expect(await shareLink({ url: "https://x/1" })).toBe("copied");
  });

  test("no share sheet on the host means the clipboard", async () => {
    setNavigator({ clipboard: { writeText: async () => {} } });
    expect(await shareLink({ url: "https://x/1" })).toBe("copied");
  });

  test("when neither route works the caller is told to show the link", async () => {
    setNavigator({
      clipboard: {
        writeText: () => rejection("SecurityError"),
      },
    });

    expect(await shareLink({ url: "https://x/1" })).toBe("manual");
  });
});
