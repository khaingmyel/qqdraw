/**
 * Landing page checks, in a real browser.
 *
 * This page is almost all layout and scroll behaviour, so the things that can
 * silently break are geometric: something sticks out past its frame, a scene
 * never gets its `--p`, Lenis does not attach, or the reduced-motion path
 * leaves content parked at the start of its animation. None of that shows up in
 * a type check.
 *
 *   bun run landing:check
 *
 * Reuses a running web app when there is one, otherwise starts it.
 */
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WEB_PORT = Number(process.env.WEB_PORT ?? 3000);
const WEB = `http://localhost:${WEB_PORT}`;
const ROOT = new URL("..", import.meta.url).pathname;
const DEBUG_PORT = 9344;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findChromium(): string {
  const override = process.env.QQDRAW_CHROME;
  if (override) {
    assert(existsSync(override), `QQDRAW_CHROME does not exist: ${override}`);
    return override;
  }

  const cache = join(process.env.HOME ?? "", "Library/Caches/ms-playwright");
  const builds = readdirSync(cache)
    .filter((entry) => /^chromium-\d+$/.test(entry))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));

  for (const build of builds) {
    const binary = join(
      cache,
      build,
      "chrome-mac-arm64",
      "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    );
    if (existsSync(binary)) return binary;
  }

  throw new Error(
    "No Chromium found. Install one with `bunx playwright install chromium` or set QQDRAW_CHROME.",
  );
}

async function reachable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForUrl(url: string, label: string): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await reachable(url)) return;
    await sleep(250);
  }
  throw new Error(`${label} never came up at ${url}`);
}

type CdpMessage = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
};

class Tab {
  private readonly socket: WebSocket;
  private seq = 0;
  private readonly pending = new Map<number, (message: CdpMessage) => void>();
  readonly logs: string[] = [];

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener("message", (event: MessageEvent) => {
      const message = JSON.parse(String(event.data)) as CdpMessage & {
        method?: string;
        params?: Record<string, unknown>;
      };

      if (typeof message.id === "number") {
        this.pending.get(message.id)?.(message);
        this.pending.delete(message.id);
        return;
      }

      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params?.exceptionDetails as
          { text?: string } | undefined;
        this.logs.push(`exception: ${details?.text ?? "unknown"}`);
      }
      if (message.method === "Log.entryAdded") {
        const entry = message.params?.entry as
          { level?: string; text?: string } | undefined;
        this.logs.push(`${entry?.level ?? "log"}: ${entry?.text ?? ""}`);
      }
    });
  }

  static async open(debugPort: number, url: string): Promise<Tab> {
    const response = await fetch(
      `http://127.0.0.1:${debugPort}/json/new?about:blank`,
      { method: "PUT" },
    );
    const target = (await response.json()) as { webSocketDebuggerUrl: string };

    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("CDP socket failed")),
        {
          once: true,
        },
      );
    });

    const tab = new Tab(socket);
    await tab.send("Page.enable", {});
    await tab.send("Runtime.enable", {});
    await tab.send("Log.enable", {});
    await tab.goto(url);
    // Headless Chrome can keep a tab hidden, which stops requestAnimationFrame
    // — and this page's scenes are painted per frame.
    await tab
      .send("Page.setWebLifecycleState", { state: "active" })
      .catch(() => {});
    await tab
      .send("Emulation.setFocusEmulationEnabled", { enabled: true })
      .catch(() => {});
    return tab;
  }

  send(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, (message) => {
        if (message.error)
          reject(new Error(`${method}: ${message.error.message}`));
        else resolve(message.result ?? {});
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = (await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { result?: { value?: T }; exceptionDetails?: { text: string } };

    if (result.exceptionDetails) {
      throw new Error(
        `evaluate failed: ${result.exceptionDetails.text}\n${expression}`,
      );
    }
    return result.result?.value as T;
  }

  async goto(url: string): Promise<void> {
    await this.send("Page.navigate", { url });
  }

  async size(width: number, height: number): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 700,
    });
  }

  async motion(value: "reduce" | "no-preference"): Promise<void> {
    await this.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });
  }

  async waitFor(
    expression: string,
    label: string,
    timeoutMs = 20_000,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.evaluate<boolean>(`!!(${expression})`)) return;
      } catch {
        // A navigation in flight destroys the context mid-evaluate; retry.
      }
      await sleep(150);
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  close(): void {
    try {
      this.socket.close();
    } catch {
      // ignore
    }
  }
}

/** Geometry: nothing horizontal escapes the document, and the board fits. */
const MEASURE = `(() => {
  const doc = document.documentElement;
  const mock = document.querySelector(".board-mock");
  const mockShown = mock ? mock.getBoundingClientRect().width > 0 : false;

  let cardsEscaping = [];
  if (mock && mockShown) {
    const frame = mock.getBoundingClientRect();
    cardsEscaping = [...mock.querySelectorAll("[data-card]")]
      .map((card, index) => {
        const rect = card.getBoundingClientRect();
        const inside =
          rect.left >= frame.left - 0.5 &&
          rect.right <= frame.right + 0.5 &&
          rect.top >= frame.top - 0.5 &&
          rect.bottom <= frame.bottom + 0.5;
        return inside ? null : { index, rect: [rect.left, rect.right, rect.top, rect.bottom], frame: [frame.left, frame.right, frame.top, frame.bottom] };
      })
      .filter(Boolean);
  }

  const scene = document.querySelector("[data-scene]");
  const cursors = scene
    ? [...scene.querySelectorAll(".scene-cursor")].map((cursor) => {
        const rect = cursor.getBoundingClientRect();
        return { x: Math.round(rect.left), y: Math.round(rect.top) };
      })
    : [];

  const cursorCss = scene
    ? [...scene.querySelectorAll(".scene-cursor")].map((cursor) => ({
        transform: getComputedStyle(cursor).transform,
        dx: cursor.style.getPropertyValue("--dx"),
      }))
    : [];

  const hero = document.querySelector("main > section");

  return {
    overflowX: doc.scrollWidth - doc.clientWidth,
    mockShown,
    cardCount: mock ? mock.querySelectorAll("[data-card]").length : 0,
    cardsEscaping,
    mockOverflowX: mock && mockShown ? mock.scrollWidth - mock.clientWidth : 0,
    lenis: doc.classList.contains("lenis"),
    sceneProgress: scene ? scene.style.getPropertyValue("--p") || null : null,
    cursors,
    cursorCss,
    heroBottom: hero
      ? Math.round(hero.getBoundingClientRect().bottom + window.scrollY)
      : -1,
  };
})()`;

type Measurement = {
  overflowX: number;
  mockShown: boolean;
  cardCount: number;
  cardsEscaping: unknown[];
  mockOverflowX: number;
  lenis: boolean;
  sceneProgress: string | null;
  cursors: { x: number; y: number }[];
  cursorCss: { transform: string; dx: string }[];
  heroBottom: number;
};

async function main(): Promise<void> {
  const started: Bun.Subprocess[] = [];
  let chrome: Bun.Subprocess | null = null;
  let tab: Tab | null = null;

  try {
    if (!(await reachable(WEB))) {
      console.log("• starting the web app");
      started.push(
        Bun.spawn(["bun", "run", "dev"], {
          cwd: join(ROOT, "apps/web"),
          env: { ...process.env, PORT: String(WEB_PORT) },
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      await waitForUrl(WEB, "web");
    } else {
      console.log("• reusing the running web app");
    }

    const profile = mkdtempSync(join(tmpdir(), "qqdraw-landing-"));
    chrome = Bun.spawn(
      [
        findChromium(),
        "--headless=new",
        `--remote-debugging-port=${DEBUG_PORT}`,
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--hide-scrollbars",
        "--disable-gpu",
        "about:blank",
      ],
      { stdout: "ignore", stderr: "ignore" },
    );
    await waitForUrl(`http://127.0.0.1:${DEBUG_PORT}/json/version`, "Chromium");

    tab = await Tab.open(DEBUG_PORT, `${WEB}/`);
    await tab.waitFor("document.querySelector('h1')", "the landing hero");

    const heading = await tab.evaluate<string>(
      "document.querySelector('h1').textContent",
    );
    assert(
      heading.includes("Pin it once") && heading.includes("Everyone sees it"),
      `hero heading is not the landing page: ${heading}`,
    );
    console.log("• landing page renders");

    // --- Layout at every width -------------------------------------------
    for (const [width, height] of [
      [1440, 900],
      [1024, 768],
      [768, 1024],
      [390, 844],
    ] as const) {
      await tab.size(width, height);
      await tab.goto(`${WEB}/`);
      await tab.waitFor(
        "document.querySelector('.board-mock')",
        "the board mock",
      );

      const result = await tab.evaluate<Measurement>(MEASURE);
      assert(
        result.overflowX <= 1,
        `${width}px scrolls sideways by ${result.overflowX}px`,
      );
      assert(
        result.cardsEscaping.length === 0,
        `${width}px: board cards escape the frame: ${JSON.stringify(result.cardsEscaping)}`,
      );
      assert(
        result.mockOverflowX <= 1,
        `${width}px: board mock overflows horizontally by ${result.mockOverflowX}px`,
      );

      const mockNote = result.mockShown
        ? `${result.cardCount} cards in frame`
        : "compact mock";
      console.log(`• ${width}×${height}: no sideways scroll · ${mockNote}`);

      // On a desktop and a tablet the hero has to be the whole first screen:
      // nothing of the next section peeking in.
      if (width >= 1024) {
        assert(
          result.heroBottom <= height,
          `${width}×${height}: the hero runs ${result.heroBottom - height}px past the first screen`,
        );
      }
    }

    // --- Lenis drives the page -------------------------------------------
    await tab.size(1440, 900);
    await tab.goto(`${WEB}/`);

    // Hydration is what starts Lenis, so wait for it rather than guessing.
    let attached = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      try {
        attached = await tab.evaluate<boolean>(
          "document.documentElement.classList.contains('lenis')",
        );
      } catch {
        // Navigation in flight; retry.
      }
      if (attached) break;
      await sleep(150);
    }

    assert(attached, "Lenis never attached to <html>");
    console.log("• Lenis attached");

    const progressAt = (fraction: number) =>
      tab!.evaluate<string>(
        `(() => {
          document.scrollingElement.scrollTop =
            (document.scrollingElement.scrollHeight - innerHeight) * ${fraction};
          return getComputedStyle(document.getElementById("page-progress")).transform;
        })()`,
      );

    const top = await progressAt(0);
    await progressAt(0.5);
    await sleep(500);
    const middle = await tab.evaluate<string>(
      "getComputedStyle(document.getElementById('page-progress')).transform",
    );
    assert(
      top !== middle,
      `the nav progress line did not move (${top} at top, ${middle} at half)`,
    );
    console.log("• nav progress line tracks scroll");

    // --- Scroll scenes ----------------------------------------------------
    // Sample at the top of the page, where the scene has not started yet.
    await progressAt(0);
    await sleep(400);
    const before = await tab.evaluate<Measurement>(MEASURE);
    assert(
      Number(before.sceneProgress ?? 0) < 0.05,
      `the scene had already started at the top of the page (--p=${before.sceneProgress})`,
    );

    await tab.evaluate<boolean>(
      `(() => {
        document.querySelector("[data-scene]").scrollIntoView({ block: "center" });
        return true;
      })()`,
    );
    await sleep(700);

    const after = await tab.evaluate<Measurement>(MEASURE);
    const progress = Number(after.sceneProgress);
    assert(
      progress > 0.85,
      `the cursor scene never reached the end of its scrub (--p=${after.sceneProgress})`,
    );

    assert(
      before.cursors.length === 3 && after.cursors.length === 3,
      "the cursor scene does not hold three cursors",
    );

    // Only the horizontal axis is compared: the page scrolled vertically
    // between the two samples, and that moves every cursor the same amount.
    const moved = after.cursors.map((cursor, index) => ({
      dx: Math.round(cursor.x - before.cursors[index]!.x),
    }));
    assert(
      moved[0]!.dx > 10 && moved[2]!.dx < -10,
      `cursors did not travel in the direction of their vectors: ${JSON.stringify(moved)}`,
    );
    console.log(
      `• cursor scene scrubs to --p=${progress.toFixed(2)} · moved ${JSON.stringify(moved)}`,
    );

    // --- The ledger fills in ---------------------------------------------
    const rowOpacity = () =>
      tab!.evaluate<number[]>(
        `[...document.querySelectorAll(".ledger-row")].map((row) =>
          Number(getComputedStyle(row).opacity))`,
      );

    /** Park the ledger's top at a fraction of the viewport height. */
    const placeLedger = async (fraction: number) => {
      await tab!.evaluate<boolean>(
        `(() => {
          const ledger = document.querySelector(".ledger-row").closest("[data-scene]");
          const top = ledger.getBoundingClientRect().top + window.scrollY;
          document.scrollingElement.scrollTop = top - innerHeight * ${fraction};
          return true;
        })()`,
      );
      await sleep(500);
    };

    // Halfway through the scrub the log is partly written: early rows are at
    // full contrast, later ones are still dim. That ordering is the effect.
    await placeLedger(0.75);
    const partial = await rowOpacity();

    assert(
      partial.length === 6,
      `the ledger has ${partial.length} rows, expected 6`,
    );
    assert(
      partial[0]! > 0.9 && partial[5]! < partial[0]! - 0.5,
      `ledger rows do not fill in order: ${JSON.stringify(partial)}`,
    );

    await placeLedger(0.2);
    const complete = await rowOpacity();
    assert(
      complete.every((opacity) => opacity > 0.99),
      `ledger rows never all go live: ${JSON.stringify(complete)}`,
    );
    console.log(
      `• ledger fills in order: ${JSON.stringify(partial)} → all live`,
    );

    // --- Reduced motion ---------------------------------------------------
    await tab.motion("reduce");
    await tab.goto(`${WEB}/`);
    await tab.waitFor(
      "document.querySelector('h1')",
      "the hero under reduced motion",
    );
    await sleep(400);

    const reduced = await tab.evaluate<Measurement>(MEASURE);
    assert(!reduced.lenis, "Lenis attached under prefers-reduced-motion");
    assert(
      reduced.sceneProgress === null,
      `reduced motion still wrote --p (${reduced.sceneProgress})`,
    );
    assert(
      reduced.overflowX <= 1,
      `reduced motion scrolls sideways by ${reduced.overflowX}px`,
    );
    console.log("• reduced motion: no Lenis, no scrub, page intact");

    // --- The workspace moved, and still works -----------------------------
    await tab.motion("no-preference");
    await tab.goto(`${WEB}/`);

    // Hydration is what starts Lenis, so wait for it rather than guessing.
    let reattached = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      try {
        reattached = await tab.evaluate<boolean>(
          "document.documentElement.classList.contains('lenis')",
        );
      } catch {
        // Navigation in flight; retry.
      }
      if (reattached) break;
      await sleep(150);
    }
    assert(reattached, "Lenis did not attach on the second visit");

    // Follow the nav button as a client-side navigation, which is the path that
    // has to tear Lenis down again.
    await tab.evaluate<boolean>(
      `(() => {
        const link = [...document.querySelectorAll("a")].find(
          (anchor) => anchor.getAttribute("href") === "/boards",
        );
        if (!link) return false;
        link.click();
        return true;
      })()`,
    );

    // Waiting for an `h1` is not enough: the previous page has one too, so the
    // poll would pass before navigation began.
    let boardsReady = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        const state = await tab.evaluate<{ path: string; text: string }>(
          "({ path: location.pathname, text: document.body.innerText })",
        );
        if (
          state.path === "/boards" &&
          /Sign in to keep your boards|Your boards/.test(state.text)
        ) {
          boardsReady = true;
          break;
        }
      } catch {
        // Navigation in flight; retry.
      }
      await sleep(150);
    }

    assert(boardsReady, "the boards page never rendered its heading");
    assert(
      !(await tab.evaluate<boolean>(
        "document.documentElement.classList.contains('lenis')",
      )),
      "Lenis stayed attached after leaving the landing page",
    );
    console.log(
      "• /boards still renders, and the landing page cleans up after itself",
    );

    // --- The auth wall ----------------------------------------------------
    const wallShape = `(() => {
      const google = [...document.querySelectorAll("a")].find((anchor) =>
        (anchor.textContent || "").includes("Continue with Google"),
      );
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        heading: document.querySelector("h1")?.textContent ?? "",
        googleHref: google ? google.getAttribute("href") : null,
        devForm: !!document.querySelector('input[name="email"]'),
      };
    })()`;

    const wall = await tab.evaluate<{
      overflowX: number;
      heading: string;
      googleHref: string | null;
      devForm: boolean;
    }>(wallShape);

    assert(
      wall.heading.includes("Your boards live with your account"),
      `the wall heading is missing: ${wall.heading}`,
    );
    assert(
      wall.googleHref !== null || wall.devForm,
      "the wall offers no way to sign in",
    );
    if (wall.googleHref) {
      assert(
        wall.googleHref.endsWith("/api/auth/google"),
        `the Google button points at ${wall.googleHref}`,
      );
    }
    assert(
      wall.overflowX <= 1,
      `the wall scrolls sideways by ${wall.overflowX}px`,
    );

    const wallOffered = [
      wall.googleHref ? "Google" : null,
      wall.devForm ? "development form" : null,
    ].filter(Boolean);
    console.log(`• auth wall: ${wallOffered.join(" + ")}`);

    await tab.size(390, 844);
    await tab.goto(`${WEB}/boards`);
    await tab.waitFor(
      "document.body.innerText.includes('Your boards live with your account')",
      "the wall on a phone",
    );
    const phoneWall = await tab.evaluate<{ overflowX: number }>(
      `({ overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth })`,
    );
    assert(
      phoneWall.overflowX <= 1,
      `the wall scrolls sideways at 390 by ${phoneWall.overflowX}px`,
    );
    console.log("• auth wall holds at 390");

    // A failed sign-in comes back as `?auth=`, is rendered server-side, and is
    // then removed from the URL so a reload does not replay it.
    await tab.size(1440, 900);
    await tab.goto(`${WEB}/boards?auth=denied`);

    let denial = { text: "", search: "" };
    for (let attempt = 0; attempt < 80; attempt++) {
      try {
        denial = await tab.evaluate<{ text: string; search: string }>(
          "({ text: document.body.innerText, search: location.search })",
        );
      } catch {
        // Navigation in flight; retry.
      }
      if (
        denial.text.includes("Sign-in was cancelled") &&
        denial.search === ""
      ) {
        break;
      }
      await sleep(150);
    }

    assert(
      denial.text.includes("Sign-in was cancelled"),
      "a failed sign-in did not explain itself on the wall",
    );
    assert(
      denial.search === "",
      `the failure reason stayed in the URL: ${denial.search}`,
    );
    console.log("• a failed sign-in explains itself, once");

    assert(
      tab.logs.length === 0,
      `the browser reported problems:\n  ${tab.logs.join("\n  ")}`,
    );
    console.log("• no browser errors");

    console.log("\n✓ Landing page verified");
  } finally {
    tab?.close();
    chrome?.kill();
    for (const process of started) process.kill();
  }
}

await main();
