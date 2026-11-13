/**
 * Presence simulation: drives two real Chromium tabs against a real API and
 * checks that a peer's cursor actually reaches the other tab's canvas.
 *
 *   bun run presence:check
 *
 * It reports three independent facts, in order, so a failure says *where* the
 * chain broke:
 *
 *   1. both tabs are distinct people   (sessionStorage identity)
 *   2. presence reaches the chrome     (header says "1 other")
 *   3. the cursor is painted           (interactive canvas gains pixels)
 *
 * Servers are reused if they are already listening, so this is safe to run next
 * to `bun run dev`. Flat 127.0.0.1 only; nothing here touches production code.
 */
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const API_PORT = Number(process.env.PORT ?? 3001);
const WEB_PORT = Number(process.env.WEB_PORT ?? 3000);
const API = `http://localhost:${API_PORT}`;
// `localhost`, not 127.0.0.1: Next's dev server rejects cross-origin dev
// requests, so the HMR socket (and error overlays) only work on the origin Next
// printed when it booted.
const WEB = `http://localhost:${WEB_PORT}`;
const ROOT = new URL("..", import.meta.url).pathname;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function reachable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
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
  throw new Error(`${label} never became reachable at ${url}`);
}

/** Highest installed Chromium from the Playwright browser cache. */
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

type Painted = {
  count: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

type WireReport = {
  sent: { presence: number; total: number };
  received: { presence: number; welcome: number; total: number };
  lastSentPresence: Record<string, unknown> | null;
  lastReceivedPresence: Record<string, unknown> | null;
};

type CdpMessage = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
};

/** Minimal Chrome DevTools Protocol client: one WebSocket per tab. */
class Tab {
  private readonly socket: WebSocket;
  private seq = 0;
  private readonly pending = new Map<number, (message: CdpMessage) => void>();
  /** Console, exception and socket events, in the order the browser saw them. */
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

      this.record(message.method, message.params);
    });
  }

  private record(method?: string, params?: Record<string, unknown>): void {
    if (method === "Runtime.consoleAPICalled") {
      const args = (params?.args ?? []) as {
        value?: unknown;
        description?: string;
      }[];
      this.logs.push(
        `console.${String(params?.type)}: ${args
          .map((arg) => String(arg.value ?? arg.description ?? ""))
          .join(" ")}`,
      );
    } else if (method === "Runtime.exceptionThrown") {
      const details = params?.exceptionDetails as { text?: string } | undefined;
      this.logs.push(`exception: ${details?.text ?? "unknown"}`);
    } else if (method === "Log.entryAdded") {
      const entry = params?.entry as
        { level?: string; text?: string } | undefined;
      this.logs.push(`${entry?.level ?? "log"}: ${entry?.text ?? ""}`);
    } else if (method === "Network.webSocketCreated") {
      this.logs.push(`ws open: ${String(params?.url)}`);
    } else if (method === "Network.webSocketFrameError") {
      this.logs.push(`ws error: ${String(params?.errorMessage)}`);
    } else if (method === "Network.webSocketClosed") {
      this.logs.push("ws closed");
    } else if (method === "Network.loadingFailed") {
      this.logs.push(
        `request failed: ${String(params?.errorText)} ${String(params?.type)}`,
      );
    }
  }

  static async open(debugPort: number, url: string): Promise<Tab> {
    // `/json/new?` takes the URL raw; percent-encoding it makes Chrome treat
    // the whole thing as a search term and never navigate. Open a blank tab and
    // navigate afterwards, so the probes below are installed before app code
    // runs.
    const response = await fetch(
      `http://127.0.0.1:${debugPort}/json/new?about:blank`,
      {
        method: "PUT",
      },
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
    await tab.send("Network.enable", {});
    // Collect page errors from the very first script, so a failed chunk load or
    // a thrown effect is visible instead of a page that just sits there.
    // The WebSocket probe records the collab wire so we can see whether a tab
    // sends presence and whether the other one receives it.
    await tab.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__qqdrawErrors = [];
        addEventListener("error", (event) => {
          window.__qqdrawErrors.push(String(event.message || event.type));
        }, true);
        addEventListener("unhandledrejection", (event) => {
          window.__qqdrawErrors.push("unhandledrejection: " + String(event.reason));
        });
        window.__qqdrawWs = [];
        (function probeWebSocket() {
          const Native = window.WebSocket;
          if (!Native) return;
          const Wrapped = function (url, protocols) {
            const socket = protocols
              ? new Native(url, protocols)
              : new Native(url);
            if (String(url).includes("/ws")) {
              const record = { url: String(url), sent: [], received: [] };
              window.__qqdrawWs.push(record);
              const send = socket.send.bind(socket);
              socket.send = function (data) {
                if (typeof data === "string") record.sent.push(data);
                return send(data);
              };
              socket.addEventListener("message", function (event) {
                if (typeof event.data === "string") record.received.push(event.data);
              });
            }
            return socket;
          };
          Wrapped.prototype = Native.prototype;
          Object.assign(Wrapped, Native);
          window.WebSocket = Wrapped;
        })();`,
    });

    await tab.goto(url);
    await tab.makeVisible();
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

  async bringToFront(): Promise<void> {
    await this.send("Page.bringToFront", {});
    await this.makeVisible();
  }

  /**
   * Headless Chrome can keep a tab `hidden`, which stops
   * `requestAnimationFrame` — and the app paints remote cursors per frame.
   * Nudging the lifecycle state makes the page render like a real foreground
   * tab, so frames actually run.
   */
  async makeVisible(): Promise<void> {
    // Not every target supports these (about:blank at creation time does not),
    // and failing to nudge visibility is not fatal for the assertions.
    try {
      await this.send("Page.setWebLifecycleState", { state: "active" });
      await this.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    } catch {
      // ignore
    }
  }

  async mouseMove(x: number, y: number): Promise<void> {
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      button: "none",
      buttons: 0,
      pointerType: "mouse",
    });
  }

  close(): void {
    this.socket.close();
  }
}

const CANVAS = "canvas.excalidraw__canvas.interactive";

/** Non-transparent pixels on the interactive layer = remote cursors. */
const PAINTED = `(() => {
  const canvas = document.querySelector(${JSON.stringify(CANVAS)});
  if (!canvas) return null;
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 0) continue;
    count++;
    const pixel = (i - 3) / 4;
    const x = pixel % canvas.width;
    const y = Math.floor(pixel / canvas.width);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { count, minX, minY, maxX, maxY };
})()`;

/** What a tab put on, and got off, the collab socket. */
const WIRE = `(() => {
  const link = (window.__qqdrawWs || []).find((record) => record.url.includes(":3001"));
  if (!link) return null;
  const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };
  const sent = link.sent.map(parse).filter(Boolean);
  const received = link.received.map(parse).filter(Boolean);
  const count = (list, type) => list.filter((message) => message.t === type).length;
  return {
    sent: { presence: count(sent, "presence"), total: sent.length },
    received: {
      presence: count(received, "presence"),
      welcome: count(received, "welcome"),
      total: received.length,
    },
    lastSentPresence: sent.filter((message) => message.t === "presence").pop() ?? null,
    lastReceivedPresence: received
      .filter((message) => message.t === "presence")
      .pop() ?? null,
  };
})()`;

const IDENTITY = `(() => {
  const raw = window.sessionStorage.getItem("qqdraw:identity:v2");
  return raw ? JSON.parse(raw) : null;
})()`;

async function waitForCanvas(tab: Tab): Promise<void> {
  for (let attempt = 0; attempt < 480; attempt++) {
    const ready = await tab.evaluate<boolean>(
      `!!document.querySelector(${JSON.stringify(CANVAS)})`,
    );
    if (ready) return;
    await sleep(250);
  }

  const page = await tab.evaluate<{
    href: string;
    title: string;
    text: string;
    errors: string[];
    overlay: string | null;
    scripts: number;
  }>(
    `({
      href: location.href,
      title: document.title,
      text: document.body.innerText.slice(0, 400),
      errors: window.__qqdrawErrors || [],
      overlay: document.querySelector("nextjs-portal")?.shadowRoot?.textContent ?? null,
      scripts: document.scripts.length,
    })`,
  );

  const unique = [...new Set(tab.logs)];
  throw new Error(
    [
      "Canvas never mounted.",
      `  url: ${page.href}`,
      `  scripts: ${page.scripts}`,
      `  text: ${page.text.replace(/\s+/g, " ")}`,
      `  page errors: ${JSON.stringify(page.errors)}`,
      page.overlay
        ? `  next overlay: ${page.overlay.slice(0, 800)}`
        : "  next overlay: none",
      `  browser log:\n    ${unique.join("\n    ")}`,
    ].join("\n"),
  );
}

async function waitForLive(tab: Tab, label: string): Promise<void> {
  for (let attempt = 0; attempt < 160; attempt++) {
    const text = await tab.evaluate<string>("document.body.innerText");
    if (/Live/.test(text) && !/Joining the board/.test(text)) return;
    await sleep(250);
  }
  throw new Error(`${label} never reached the Live state`);
}

async function main(): Promise<void> {
  const started: Bun.Subprocess[] = [];
  let chrome: Bun.Subprocess | null = null;
  let boardId: string | null = null;
  const tabs: Tab[] = [];

  try {
    // --- servers ---------------------------------------------------------
    if (!(await reachable(`${API}/api/health`))) {
      console.log("• starting the API");
      started.push(
        Bun.spawn(["bun", "src/index.ts"], {
          cwd: join(ROOT, "apps/server"),
          env: { ...process.env, PORT: String(API_PORT) },
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      await waitForUrl(`${API}/api/health`, "API");
    } else {
      console.log("• reusing the running API");
    }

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

    const created = await fetch(`${API}/api/boards`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Presence simulation" }),
    });
    assert(
      created.status === 201,
      `POST /api/boards returned ${created.status}`,
    );
    boardId = ((await created.json()) as { id: string }).id;

    // --- one browser, two tabs -------------------------------------------
    const profile = mkdtempSync(join(tmpdir(), "qqdraw-presence-"));
    const debugPort = 9333;
    chrome = Bun.spawn(
      [
        findChromium(),
        "--headless=new",
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--window-size=1280,900",
        "about:blank",
      ],
      { stdout: "ignore", stderr: "ignore" },
    );
    await waitForUrl(`http://127.0.0.1:${debugPort}/json/version`, "Chromium");

    const url = `${WEB}/b/${boardId}`;
    const tabA = await Tab.open(debugPort, url);
    tabs.push(tabA);
    await waitForCanvas(tabA);
    await waitForLive(tabA, "tab A");

    const tabB = await Tab.open(debugPort, url);
    tabs.push(tabB);
    await waitForCanvas(tabB);
    await waitForLive(tabB, "tab B");
    console.log("• two tabs joined");

    // 1. distinct people
    const idA = await tabA.evaluate<{ userId: string; name: string } | null>(
      IDENTITY,
    );
    const idB = await tabB.evaluate<{ userId: string; name: string } | null>(
      IDENTITY,
    );
    assert(idA && idB, "both tabs have an identity");
    console.log(`• tab A: ${idA.name} (${idA.userId.slice(0, 8)})`);
    console.log(`• tab B: ${idB.name} (${idB.userId.slice(0, 8)})`);
    assert(
      idA.userId !== idB.userId,
      "tabs of one browser are distinct people (this is the bug that hid cursors)",
    );

    // 2. presence reaches the chrome
    await tabA.bringToFront();
    const rosterText = await tabA.evaluate<string>("document.body.innerText");
    assert(
      /1 other/.test(rosterText),
      `tab A should see one other person in the header; it said:\n${rosterText}`,
    );
    console.log("• tab A roster says 1 other");

    // Input only reaches the focused tab, so drive B in front, then hand focus
    // back to A before measuring: A needs the frame loop to paint what it got.
    const before = await tabA.evaluate<Painted | null>(PAINTED);
    assert(before, "interactive canvas is readable");

    await tabB.bringToFront();
    for (const [x, y] of [
      [600, 320],
      [640, 360],
      [680, 400],
      [720, 440],
    ]) {
      await tabB.mouseMove(x, y);
      await sleep(80);
    }
    await tabB.mouseMove(700, 420);
    await sleep(500);

    await tabA.bringToFront();
    await sleep(800);

    // 3. the cursor is painted
    const after = await tabA.evaluate<Painted | null>(PAINTED);
    assert(after, "interactive canvas is readable");

    const wireB = await tabB.evaluate<WireReport | null>(WIRE);
    const wireA = await tabA.evaluate<WireReport | null>(WIRE);
    console.log(`• tab B wire: ${JSON.stringify(wireB)}`);
    console.log(`• tab A wire: ${JSON.stringify(wireA)}`);

    console.log(
      `• remote cursor pixels in tab A: ${before.count} → ${after.count}`,
    );
    assert(
      after.count > before.count,
      [
        "tab A painted nothing for tab B's pointer: presence arrived but no cursor was drawn.",
        `  browser log:\n    ${[...new Set(tabA.logs)].join("\n    ")}`,
      ].join("\n"),
    );
    console.log(
      `• cursor bounding box: ${after.maxX - after.minX + 1}×${after.maxY - after.minY + 1} at ${after.minX},${after.minY}`,
    );

    // ...and the reverse direction, so both tabs are equal participants.
    await tabB.bringToFront();
    const beforeB = await tabB.evaluate<Painted | null>(PAINTED);
    await tabA.bringToFront();
    for (const [x, y] of [
      [420, 260],
      [460, 300],
    ]) {
      await tabA.mouseMove(x, y);
      await sleep(80);
    }
    await sleep(500);

    await tabB.bringToFront();
    await sleep(800);
    const afterB = await tabB.evaluate<Painted | null>(PAINTED);
    assert(beforeB && afterB, "interactive canvas is readable");
    console.log(
      `• remote cursor pixels in tab B: ${beforeB.count} → ${afterB.count}`,
    );
    assert(afterB.count > beforeB.count, "tab B did not paint tab A's cursor");

    console.log("\n✓ Presence verified in a real browser");
  } finally {
    for (const tab of tabs) tab.close();
    chrome?.kill();
    for (const process of started) process.kill();
    if (boardId) {
      await fetch(`${API}/api/boards/${boardId}`, { method: "DELETE" }).catch(
        () => {},
      );
    }
  }
}

await main();
