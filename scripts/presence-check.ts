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
 *   2. presence reaches the chrome     (members panel lists the peer)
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

type GridInk = {
  ink: number;
  width: number;
  height: number;
  /** Lattice pitch in CSS px; null when the canvas is empty. */
  pitch: number | null;
  /** Dot diameter in CSS px; null when the canvas is empty. */
  dotSize: number | null;
  firstRow: number;
};

type WireReport = {
  sent: {
    presence: number;
    elements: number;
    liveElements: number;
    total: number;
  };
  received: {
    presence: number;
    elements: number;
    welcome: number;
    total: number;
  };
  lastSentPresence: Record<string, unknown> | null;
  lastSentElements: unknown[];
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
  private readonly targetId: string;
  private readonly debugPort: number;
  private seq = 0;
  private readonly pending = new Map<number, (message: CdpMessage) => void>();
  /** Console, exception and socket events, in the order the browser saw them. */
  readonly logs: string[] = [];

  private constructor(socket: WebSocket, targetId: string, debugPort: number) {
    this.socket = socket;
    this.targetId = targetId;
    this.debugPort = debugPort;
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
    const target = (await response.json()) as {
      id: string;
      webSocketDebuggerUrl: string;
    };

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

    const tab = new Tab(socket, target.id, debugPort);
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

  /** A single-key shortcut, the way the canvas's keyboard handlers see it. */
  async press(key: string): Promise<void> {
    const code = `Key${key.toUpperCase()}`;
    await this.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code,
      text: key,
      windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
    });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code });
  }

  /**
   * A click on empty canvas. Besides being the gesture itself, it is how the
   * editor gets focus: keyboard shortcuts only reach it once something inside
   * the container is the active element, and a headless tab starts on `body`.
   */
  async click(x: number, y: number): Promise<void> {
    for (const type of ["mousePressed", "mouseReleased"] as const) {
      await this.send("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        button: "left",
        buttons: type === "mousePressed" ? 1 : 0,
        clickCount: 1,
        pointerType: "mouse",
      });
    }
  }

  /**
   * A left-button drag, in `steps` moves spread over `duration` ms. Used to pan
   * the canvas continuously, which no click can do.
   */
  async drag(
    from: { x: number; y: number },
    to: { x: number; y: number },
    steps: number,
    duration: number,
  ): Promise<void> {
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: from.x,
      y: from.y,
      button: "left",
      buttons: 1,
      clickCount: 1,
      pointerType: "mouse",
    });

    const pause = duration / steps;
    for (let step = 1; step <= steps; step++) {
      const progress = step / steps;
      await this.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: Math.round(from.x + (to.x - from.x) * progress),
        y: Math.round(from.y + (to.y - from.y) * progress),
        button: "left",
        buttons: 1,
        pointerType: "mouse",
      });
      await sleep(pause);
    }

    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: to.x,
      y: to.y,
      button: "left",
      buttons: 0,
      clickCount: 1,
      pointerType: "mouse",
    });
  }

  close(): void {
    // Closing the CDP socket is not closing the tab: the page keeps running,
    // keeps its collab socket open and keeps showing up as a peer. Close the
    // target so "peer left" is what the other tab actually sees.
    void fetch(
      `http://127.0.0.1:${this.debugPort}/json/close/${this.targetId}`,
    ).catch(() => {});
    this.socket.close();
  }
}

/**
 * A bare protocol client. Driving presence over a raw socket instead of a second
 * browser tab means each cadence is exact, and the watcher tab can stay focused
 * (input only reaches the focused tab, but reception does not care).
 */
class WirePeer {
  private readonly socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
  }

  static async join(
    boardId: string,
    userId: string,
    name: string,
  ): Promise<WirePeer> {
    const socket = new WebSocket(`ws://localhost:${API_PORT}/ws`);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("presence probe socket failed")),
        { once: true },
      );
    });

    const peer = new WirePeer(socket);
    socket.send(
      JSON.stringify({ t: "hello", boardId, user: { userId, name } }),
    );
    await peer.welcomed();
    return peer;
  }

  private welcomed(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("presence probe was never welcomed")),
        5_000,
      );
      this.socket.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data)) as { t?: string };
        if (message.t !== "welcome") return;
        clearTimeout(timer);
        resolve();
      });
    });
  }

  presence(x: number, y: number, tool?: string): void {
    this.socket.send(
      JSON.stringify({
        t: "presence",
        pointer: tool ? { x, y, tool } : { x, y },
        button: "up",
        selectedElementIds: [],
      }),
    );
  }

  sendElements(elements: unknown[]): void {
    this.socket.send(JSON.stringify({ t: "elements", elements }));
  }

  /** What a followed tab pushes: the scene rectangle it can see. */
  sendViewport(bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): void {
    this.socket.send(JSON.stringify({ t: "viewport", bounds }));
  }

  close(): void {
    this.socket.close();
  }
}

/**
 * The host, standing at the door on the harness's behalf.
 *
 * A guest no longer walks into a public board: the tab knocks and waits for the
 * host to let it in. The browser here is deliberately signed out — that is what
 * makes two tabs two cursors — so each board needs one *signed-in* socket to
 * answer the door, otherwise every guest tab below would sit on the waiting
 * screen forever. The cookie rides the upgrade, which is how the server resolves
 * this socket to the board's owner.
 *
 * It also covers the race the queue exists for: a knock that arrives before the
 * host is in the room is handed over in `welcome.requests`.
 */
class HostDoor {
  private readonly socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as {
        t?: string;
        request?: { socketId?: string };
        requests?: { socketId?: string }[];
      };

      if (message.t === "welcome") {
        for (const request of message.requests ?? []) {
          if (request.socketId) this.approve(request.socketId);
        }
        return;
      }

      if (message.t === "join-request" && message.request?.socketId) {
        this.approve(message.request.socketId);
      }
    });
  }

  static async open(boardId: string, cookie: string): Promise<HostDoor> {
    // Bun's client takes an options object, which is how the session cookie is
    // presented to the upgrade the same way a browser presents it.
    const socket = new WebSocket(`ws://localhost:${API_PORT}/ws`, {
      headers: { cookie },
    });
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("host door socket failed")),
        { once: true },
      );
    });

    const door = new HostDoor(socket);
    // The account decides identity, so the claimed user here is only what a peer
    // without a session would have been called.
    socket.send(
      JSON.stringify({
        t: "hello",
        boardId,
        user: { userId: "host-door", name: "Presence harness" },
      }),
    );
    await door.welcomed();
    return door;
  }

  private welcomed(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("the host door was never welcomed")),
        5_000,
      );
      this.socket.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data)) as { t?: string };
        if (message.t !== "welcome") return;
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private approve(socketId: string): void {
    this.socket.send(JSON.stringify({ t: "approve", socketId }));
  }

  close(): void {
    this.socket.close();
  }
}

/** A rectangle whose stroke is easy to find in the rendered pixels. */
const PROBE_STROKE = { r: 255, g: 0, b: 0 };

function probeRect(
  id: string,
  x: number,
  y: number,
  version: number,
  isDeleted = false,
): Record<string, unknown> {
  return {
    id,
    type: "rectangle",
    x,
    y,
    width: 180,
    height: 120,
    angle: 0,
    strokeColor: "#ff0000",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 4,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: 1,
    version,
    versionNonce: version * 7919,
    isDeleted,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    index: "a0",
  };
}

/**
 * Records the probe rectangle's drawn position every animation frame, in CSS
 * pixels. Reading the *static* canvas means this measures elements, not cursors.
 */
function sampleElement(ms: number): string {
  const { r, g, b } = PROBE_STROKE;
  return `new Promise((resolve) => {
    const canvas = document.querySelector("canvas.excalidraw__canvas.static");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const ratio = canvas.width / canvas.getBoundingClientRect().width;
    const samples = [];
    const start = performance.now();
    const tick = () => {
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < ${r - 60} || data[i + 1] > ${g + 90} || data[i + 2] > ${b + 90}) continue;
        const pixel = i / 4;
        sumX += pixel % canvas.width;
        sumY += Math.floor(pixel / canvas.width);
        count++;
      }
      samples.push({
        t: Math.round(performance.now() - start),
        x: count ? sumX / count / ratio : 0,
        y: count ? sumY / count / ratio : 0,
        n: count,
      });
      if (performance.now() - start < ${ms}) requestAnimationFrame(tick);
      else resolve(samples);
    };
    requestAnimationFrame(tick);
  })`;
}

/** Probe-coloured pixels on the static layer right now: what elements are drawn. */
async function redPixels(tab: Tab): Promise<number> {
  const samples = await tab.evaluate<CursorSample[]>(sampleElement(160));
  return samples.reduce((most, sample) => Math.max(most, sample.n), 0);
}

/**
 * Records the minimap's viewport rectangle every animation frame. The minimap is
 * pushed from the canvas on every scroll change, so this is a readable proxy for
 * "where the board sits", without needing the editor's internal state.
 */
function sampleViewport(ms: number): string {
  return `new Promise((resolve) => {
    const node = document.querySelector("[data-overview-viewport]");
    if (!node) return resolve([]);
    const samples = [];
    const start = performance.now();
    const tick = () => {
      samples.push({
        t: Math.round(performance.now() - start),
        x: Number(node.getAttribute("x")),
        y: Number(node.getAttribute("y")),
        n: 1,
      });
      if (performance.now() - start < ${ms}) requestAnimationFrame(tick);
      else resolve(samples);
    };
    requestAnimationFrame(tick);
  })`;
}

/** Each scenario gets its own element: the server compares versions per id, so
 * reusing one id with a counter that restarts makes it reject the updates. */
let probeSequence = 0;

/**
 * Moves an element, then delivers a packet about a *different* element halfway
 * through the settle. Peers only send what changed, so this is what happens when
 * two people drag at once; the settled element must keep walking to its target
 * instead of freezing where it happened to be.
 */
async function measureInterference(
  tab: Tab,
  peer: WirePeer,
): Promise<{ travelledAfterInterference: number; maxStep: number }> {
  const id = `probe-settle-${++probeSequence}`;
  const other = `probe-noise-${probeSequence}`;
  const from = { x: 240, y: 200 };
  peer.sendElements([probeRect(id, from.x, from.y, 1)]);
  await sleep(350);

  const sampling = tab.evaluate<CursorSample[]>(sampleElement(900));

  await sleep(20);
  peer.sendElements([probeRect(id, from.x + 80, from.y, 2)]);
  await sleep(80);
  peer.sendElements([probeRect(id, from.x + 160, from.y, 3)]);
  await sleep(60);
  // A deleted element, so it is a packet about something else that paints nothing.
  peer.sendElements([probeRect(other, 0, 0, 1, true)]);

  const samples = (await sampling).filter((sample) => sample.n > 0);
  // Only the tail matters: the element has to keep walking after the packet that
  // had nothing to do with it.
  const atInterference =
    samples.find((sample) => sample.t >= 165) ?? samples[0]!;
  const tail = samples.slice(-3);
  const final =
    tail.reduce((sum, sample) => sum + sample.x, 0) / Math.max(1, tail.length);

  // Remove it, so the next scenario measures only its own element.
  peer.sendElements([probeRect(id, from.x + 160, from.y, 4, true)]);
  await sleep(250);

  return {
    travelledAfterInterference: Number(
      Math.abs(final - atInterference.x).toFixed(1),
    ),
    maxStep: summarize(samples).maxStep,
  };
}

/** Drags the probe element across the board at a given cadence. */
async function measureElementMotion(
  tab: Tab,
  peer: WirePeer,
  spec: { label: string; interval: number; stepPx: number; steps: number },
): Promise<ReturnType<typeof summarize>> {
  const id = `probe-rect-${++probeSequence}`;
  const from = { x: 240, y: 200 };
  peer.sendElements([probeRect(id, from.x, from.y, 1)]);
  await sleep(400);

  const total = spec.steps * spec.interval;
  const sampling = tab.evaluate<CursorSample[]>(sampleElement(total + 300));

  let version = 1;
  let x = from.x;
  for (let index = 0; index < spec.steps; index++) {
    version += 1;
    x = from.x + spec.stepPx * (index + 1);
    peer.sendElements([probeRect(id, x, from.y, version)]);
    await sleep(spec.interval);
  }

  const samples = await sampling;

  // Remove it, so the next scenario measures only its own element.
  version += 1;
  peer.sendElements([probeRect(id, x, from.y, version, true)]);
  await sleep(250);

  return summarize(samples.filter((sample) => sample.t <= total + 200));
}

type MotionSpec = {
  label: string;
  steps: number;
  /** Delay before the next packet, in ms. A function makes it jittery. */
  interval: number | (() => number);
  /** Scene px travelled between packets. */
  stepPx: number;
};

/** Drives a peer along a line at a fixed cadence and reports how it rendered. */
async function measureMotion(
  tab: Tab,
  peer: WirePeer,
  spec: MotionSpec,
): Promise<ReturnType<typeof summarize>> {
  // Park the cursor at the start and let the easing settle, so the measurement
  // covers only steady motion.
  const from = { x: 260, y: 220 };
  peer.presence(from.x, from.y);
  await sleep(350);

  const delays = Array.from({ length: spec.steps }, () =>
    typeof spec.interval === "number" ? spec.interval : spec.interval(),
  );
  const total = delays.reduce((sum, delay) => sum + delay, 0);

  const sampling = tab.evaluate<CursorSample[]>(sampleCursor(total + 300));

  let x = from.x;
  let y = from.y;
  for (let index = 0; index < spec.steps; index++) {
    x += spec.stepPx;
    y += spec.stepPx * 0.6;
    peer.presence(x, y);
    await sleep(delays[index]!);
  }

  const samples = await sampling;
  // Drop the tail after the last packet: it is the easing settling, not motion.
  return summarize(samples.filter((sample) => sample.t <= total + 200));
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

/**
 * Hashes the pixels a remote cursor painted, anchored at the cursor's own
 * bounding box. The name label is included, but it is identical for every tool,
 * so a difference in the hash can only come from the glyph.
 */
const CURSOR_SIGNATURE = `new Promise((resolve) => {
  const canvas = document.querySelector("canvas.excalidraw__canvas.interactive");
  if (!canvas) return resolve(null);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const ratio = canvas.width / canvas.getBoundingClientRect().width;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);

  let minX = Infinity;
  let minY = Infinity;
  const opaque = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 8) continue;
    const pixel = i / 4;
    const px = pixel % canvas.width;
    const py = Math.floor(pixel / canvas.width);
    opaque.push(px, py);
    if (px < minX) minX = px;
    if (py < minY) minY = py;
  }
  if (opaque.length === 0) return resolve({ count: 0, hash: "none" });

  // 30x30 CSS px from the top-left of the ink: the glyph, plus part of the
  // label, which is the same for every tool.
  const size = Math.round(30 * ratio);
  let hash = 2166136261;
  let count = 0;
  for (let index = 0; index < opaque.length; index += 2) {
    const px = opaque[index];
    const py = opaque[index + 1];
    if (px < minX || px >= minX + size) continue;
    if (py < minY || py >= minY + size) continue;
    count++;
    // Relative to the anchor: this is a *shape* signature, so a cursor that is
    // still drifting by a pixel does not look like a different tool.
    hash = Math.imul(hash ^ (px - minX), 16777619);
    hash = Math.imul(hash ^ (py - minY), 16777619);
  }
  resolve({
    count,
    hash: (hash >>> 0).toString(16),
    at: [Math.round(minX / ratio), Math.round(minY / ratio)],
  });
})`;

type CursorSignature = { count: number; hash: string; at: [number, number] };

/** Geometry and state of the board minimap, plus the canvas islands it must not cover. */
const MINIMAP = `(() => {
  const box = (el) => {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  };
  const map = document.querySelector("[data-minimap-map]");
  const toggle = document.querySelector("[data-minimap-toggle]");
  const viewport = document.querySelector("[data-overview-viewport]");
  const number = (el, name) => (el ? Number(el.getAttribute(name)) : null);
  return {
    open: toggle ? toggle.getAttribute("aria-pressed") === "true" : null,
    elements: document.querySelectorAll("[data-overview-element]").length,
    viewport: viewport
      ? {
          x: number(viewport, "x"),
          y: number(viewport, "y"),
          width: number(viewport, "width"),
          height: number(viewport, "height"),
        }
      : null,
    map: box(map),
    toggle: box(toggle),
    /** Resolved paint, so a Tailwind class that never generated is caught. */
    paint: {
      element: document.querySelector("[data-overview-element]")
        ? getComputedStyle(document.querySelector("[data-overview-element]")).fill
        : null,
      viewport: viewport ? getComputedStyle(viewport).stroke : null,
    },
    islands: [
      box(document.querySelector(".layer-ui__wrapper__footer-left")),
      box(document.querySelector(".layer-ui__wrapper__footer-right")),
      box(document.querySelector(".App-toolbar")),
    ].filter(Boolean),
    stored: localStorage.getItem("qqdraw-minimap"),
  };
})()`;

type MinimapReport = {
  open: boolean | null;
  elements: number;
  viewport: { x: number; y: number; width: number; height: number } | null;
  map: { x: number; y: number; width: number; height: number } | null;
  toggle: { x: number; y: number; width: number; height: number } | null;
  paint: { element: string | null; viewport: string | null };
  islands: { x: number; y: number; width: number; height: number }[];
  stored: string | null;
};

/**
 * Grid ink on the *static* canvas: neutral pixels darker than the paper.
 *
 * The canvas is opaque, so there is no transparency to count; on an empty board
 * every pixel that is not the background *is* the grid. Neutral keeps the
 * count honest if a cursor or a collaborator hue ever lands here (they are
 * drawn on the interactive layer anyway), and the paper itself sits at #f5f5f3
 * in light mode and #ffffff in dark, both above the cutoff.
 *
 * `pitch` and `dotSize` come from the topmost row of ink, grouped into dots, and
 * are reported in CSS pixels so they can be compared with the gallery's
 * `.grid-surface` (a 24px tile with a 1px dot) at any device pixel ratio.
 */
const GRID_INK = `(() => {
  const canvas = document.querySelector("canvas.excalidraw__canvas.static");
  if (!canvas) return null;
  const context = canvas.getContext("2d");
  if (!context) return null;

  const { width, height } = canvas;
  const { data } = context.getImageData(0, 0, width, height);

  const isInk = (x, y) => {
    const index = (y * width + x) * 4;
    if (data[index + 3] === 0) return false;
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    // Neutral only: the grid tokens are achromatic, by design.
    if (Math.max(r, g, b) - Math.min(r, g, b) > 10) return false;
    // Lighter than any grid token: paper.
    return r < 242;
  };

  let ink = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isInk(x, y)) ink += 1;
    }
  }

  // Group the ink columns of the first dotted row: consecutive starts are the
  // lattice pitch, and each group's width is the dot's diameter.
  let firstRow = -1;
  for (let y = 0; y < height && firstRow < 0; y++) {
    for (let x = 0; x < width; x++) {
      if (isInk(x, y)) { firstRow = y; break; }
    }
  }

  let pitch = null;
  let dotSize = null;
  if (firstRow >= 0) {
    const groups = [];
    for (let x = 0; x < width; x++) {
      if (!isInk(x, firstRow)) continue;
      const last = groups[groups.length - 1];
      if (last && x - last[last.length - 1] === 1) last.push(x);
      else groups.push([x]);
    }
    const starts = groups.map((group) => group[0]);
    const gaps = starts.slice(1).map((x, index) => x - starts[index]);
    // The lattice is offset by the scroll position, so gaps alternate by a
    // pixel; the median is the pitch.
    gaps.sort((a, b) => a - b);
    const dpr = window.devicePixelRatio || 1;
    pitch = gaps.length ? gaps[Math.floor(gaps.length / 2)] / dpr : null;

    // The dot's width comes from its widest row: the first row to have any ink
    // is the disc's soft top edge, one pixel wide even when the dot is two.
    let widest = 0;
    for (let y = 0; y < height; y++) {
      let run = 0;
      for (let x = 0; x < width; x++) {
        run = isInk(x, y) ? run + 1 : 0;
        if (run > widest) widest = run;
      }
    }
    dotSize = widest / dpr;
  }

  return { ink, width, height, pitch, dotSize, firstRow };
})()`;

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/**
 * Distance between two minimap viewport rectangles, in map pixels. Both tabs fit
 * the same board into the same panel, so this reads as "how differently are
 * they looking at it" without needing scene coordinates.
 */
function viewportGap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): number {
  const dx = a.x + a.width / 2 - (b.x + b.width / 2);
  const dy = a.y + a.height / 2 - (b.y + b.height / 2);
  return Math.round(Math.hypot(dx, dy) * 10) / 10;
}

/** What a tab put on, and got off, the collab socket. */
const WIRE = `(() => {
  const link = (window.__qqdrawWs || []).find((record) => record.url.includes(":3001"));
  if (!link) return null;
  const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };
  const sent = link.sent.map(parse).filter(Boolean);
  const received = link.received.map(parse).filter(Boolean);
  const count = (list, type) => list.filter((message) => message.t === type).length;
  const elementsSent = sent
    .filter((message) => message.t === "elements")
    .flatMap((message) => message.elements || []);
  return {
    sent: {
      presence: count(sent, "presence"),
      elements: count(sent, "elements"),
      liveElements: elementsSent.filter((element) => element.isDeleted !== true)
        .length,
      total: sent.length,
    },
    received: {
      presence: count(received, "presence"),
      elements: count(received, "elements"),
      welcome: count(received, "welcome"),
      total: received.length,
    },
    lastSentPresence: sent.filter((message) => message.t === "presence").pop() ?? null,
    lastSentElements:
      sent
        .filter((message) => message.t === "elements")
        .map((message) =>
          (message.elements || []).map((element) => ({
            id: element.id,
            x: element.x,
            y: element.y,
            version: element.version,
            isDeleted: element.isDeleted,
          })),
        )
        .slice(-2),
    lastReceivedPresence: received
      .filter((message) => message.t === "presence")
      .pop() ?? null,
  };
})()`;

type CursorSample = { t: number; x: number; y: number; n: number };

/**
 * Records the drawn cursor's position on every animation frame, so the test can
 * tell a cursor that glides from one that advances in visible steps.
 */
function sampleCursor(ms: number): string {
  return `new Promise((resolve) => {
    const canvas = document.querySelector("canvas.excalidraw__canvas.interactive");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const samples = [];
    const start = performance.now();
    const tick = () => {
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 0) continue;
        const pixel = (i - 3) / 4;
        sumX += pixel % canvas.width;
        sumY += Math.floor(pixel / canvas.width);
        count++;
      }
      samples.push({
        t: Math.round(performance.now() - start),
        x: count ? sumX / count : 0,
        y: count ? sumY / count : 0,
        n: count,
      });
      if (performance.now() - start < ${ms}) requestAnimationFrame(tick);
      else resolve(samples);
    };
    requestAnimationFrame(tick);
  })`;
}

function summarize(samples: CursorSample[]): {
  frames: number;
  distinct: number;
  medianStep: number;
  maxStep: number;
  stalled: number;
  speedSpread: number;
} {
  const seen = samples.filter((sample) => sample.n > 0);
  const positions = new Set(
    seen.map(
      (sample) => `${Math.round(sample.x * 2)}:${Math.round(sample.y * 2)}`,
    ),
  );

  const steps: number[] = [];
  for (let index = 1; index < seen.length; index++) {
    const a = seen[index - 1]!;
    const b = seen[index]!;
    steps.push(Math.hypot(b.x - a.x, b.y - a.y));
  }

  const sorted = [...steps].sort((left, right) => left - right);
  const moving = steps.filter((step) => step > 0.05);
  const mean = moving.length
    ? moving.reduce((total, step) => total + step, 0) / moving.length
    : 0;
  const variance = moving.length
    ? moving.reduce((total, step) => total + (step - mean) ** 2, 0) /
      moving.length
    : 0;

  return {
    frames: seen.length,
    distinct: positions.size,
    medianStep: sorted.length
      ? Number(sorted[Math.floor(sorted.length / 2)]!.toFixed(2))
      : 0,
    maxStep: sorted.length ? Number(sorted[sorted.length - 1]!.toFixed(2)) : 0,
    // Frames where nothing moved. High means the cursor sits still and then
    // jumps, which is what "steppy" looks like.
    stalled: Number((1 - moving.length / Math.max(1, steps.length)).toFixed(2)),
    // Coefficient of variation of per-frame speed: 0 is constant speed.
    speedSpread: mean ? Number((Math.sqrt(variance) / mean).toFixed(2)) : 0,
  };
}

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

/**
 * Sign in through the dev route and return the cookie header, so the harness can
 * act as an account owner without a browser.
 */
async function signIn(email: string, name: string): Promise<string> {
  const response = await fetch(`${API}/api/auth/dev`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, name }),
  });
  assert(
    response.status === 200,
    `POST /api/auth/dev returned ${response.status} (is AUTH_DEV_BYPASS=1 set?)`,
  );

  const setCookie = response.headers.getSetCookie()[0];
  assert(setCookie, "dev sign-in did not set a cookie");
  return setCookie.split(";")[0]!;
}

async function main(): Promise<void> {
  const started: Bun.Subprocess[] = [];
  let chrome: Bun.Subprocess | null = null;
  let boardId: string | null = null;
  let cookie = "";
  const extraBoards: string[] = [];
  const tabs: Tab[] = [];
  /** One signed-in socket per board, admitting the guest tabs this harness uses. */
  const doors: HostDoor[] = [];

  try {
    // --- servers ---------------------------------------------------------
    if (!(await reachable(`${API}/api/health`))) {
      console.log("• starting the API");
      started.push(
        Bun.spawn(["bun", "src/index.ts"], {
          cwd: join(ROOT, "apps/server"),
          env: {
            ...process.env,
            PORT: String(API_PORT),
            AUTH_DEV_BYPASS: "1",
          },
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

    // Boards belong to an account now. The harness signs itself in, creates the
    // boards, and then leaves the *browser tabs* signed out on purpose: guests
    // get a per-tab identity, which is what makes two tabs two cursors.
    cookie = await signIn("presence@qqdraw.test", "Presence harness");

    const created = await fetch(`${API}/api/boards`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ title: "Presence simulation" }),
    });
    assert(
      created.status === 201,
      `POST /api/boards returned ${created.status}`,
    );
    boardId = ((await created.json()) as { id: string }).id;

    // The browser tabs below stay signed out on purpose, so the board needs a
    // signed-in socket to answer their knocks. Opening it first also means the
    // host is inside before the first tab arrives.
    doors.push(await HostDoor.open(boardId, cookie));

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
    //
    // The people list moved from header chips into the members panel, so this
    // opens it and looks for the other tab by name — the roster is the same data
    // the cursors use, which is what makes this a presence check and not a
    // markup check.
    await tabA.bringToFront();
    const openedPanel = await tabA.evaluate<string>(
      `(() => {
        const trigger = document.querySelector('[aria-haspopup="dialog"]');
        if (!trigger) return "no trigger";
        trigger.click();
        return "opened";
      })()`,
    );
    assert(
      openedPanel === "opened",
      `opening the members panel: ${openedPanel}`,
    );
    await sleep(250);

    const rosterText = await tabA.evaluate<string>("document.body.innerText");
    assert(
      rosterText.includes(idB.name),
      `tab A should list ${idB.name} in the members panel; it said:\n${rosterText}`,
    );
    assert(
      // Two guest tabs plus the host's own socket, which is in the room by
      // design: it is the one that lets guests in.
      /3 online/.test(rosterText),
      `tab A should count both tabs and the host as online; it said:\n${rosterText}`,
    );

    await tabA.evaluate(
      `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`,
    );
    await sleep(150);
    console.log(`• tab A members panel lists ${idB.name}`);

    // An empty board must still show the minimap: with no elements there is no
    // scene change to trigger an update, so the first push has to be on mount.
    const emptyBoard = await tabA.evaluate<MinimapReport | null>(MINIMAP);
    assert(
      emptyBoard?.open && emptyBoard.map && emptyBoard.viewport,
      `a new, empty board should still show the minimap: ${JSON.stringify(emptyBoard)}`,
    );
    assert(
      emptyBoard.elements === 0,
      `a new board should have no element boxes, got ${emptyBoard.elements}`,
    );
    console.log("• minimap renders on an empty board");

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

    // 3b. picking a tool reaches the other tab, with no pointer movement to
    // carry it. This is the path a real person takes: press R, and everyone
    // else's view of your cursor changes.
    await tabB.bringToFront();
    await tabB.click(760, 300);
    await sleep(120);
    await tabB.press("r");
    await sleep(400);
    const wireAfterTool = await tabA.evaluate<WireReport | null>(WIRE);
    const toolAfterPick = (
      wireAfterTool?.lastReceivedPresence as
        { pointer?: { tool?: string } } | undefined
    )?.pointer?.tool;
    console.log(`• tab A sees tab B's tool after pressing R: ${toolAfterPick}`);
    assert(
      toolAfterPick === "rectangle",
      `selecting the rectangle tool should travel with presence, tab A got: ${toolAfterPick}`,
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

    // 4. motion smoothness across packet cadences
    // Close the second tab so only the probe peer is on the canvas, then drive
    // the same path at different rates. `stalled` frames and `speedSpread` are
    // what "steppy" looks like numerically.
    tabB.close();
    await tabA.bringToFront();
    await sleep(700);

    const scenarios: MotionSpec[] = [
      { label: "slow   45ms/6px", steps: 24, interval: 45, stepPx: 6 },
      { label: "steady 40ms/24px", steps: 28, interval: 40, stepPx: 24 },
      { label: "fast   40ms/60px", steps: 24, interval: 40, stepPx: 60 },
      {
        label: "jittery 15-90ms/24px",
        steps: 26,
        interval: () => 15 + Math.random() * 75,
        stepPx: 24,
      },
    ];

    const probe = await WirePeer.join(boardId, `probe-${Date.now()}`, "Probe");
    try {
      for (const spec of scenarios) {
        const stats = await measureMotion(tabA, probe, spec);
        console.log(`• ${spec.label}: ${JSON.stringify(stats)}`);
      }

      // 5. moving an element, not a cursor
      console.log("• element motion:");
      for (const spec of [
        { label: "as sent 40ms/24px", interval: 40, stepPx: 24, steps: 24 },
        { label: "reference 16ms/10px", interval: 16, stepPx: 10, steps: 40 },
      ]) {
        const stats = await measureElementMotion(tabA, probe, spec);
        console.log(`  ${spec.label}: ${JSON.stringify(stats)}`);
      }

      // Easing writes geometry back into the scene every frame. If that leaked
      // into the sync diff, the watcher would re-broadcast it: it must never send
      // a *live* element. (Tombstones are different: Excalidraw bumps a deleted
      // element's version itself so an older peer copy cannot resurrect it.)
      const interference = await measureInterference(tabA, probe);
      console.log(
        `• element keeps moving when another peer's packet lands: ${interference.travelledAfterInterference}px travelled after it (max step ${interference.maxStep})`,
      );
      assert(
        interference.travelledAfterInterference > 25,
        "an unrelated packet froze an element mid-ease; it never reached its target",
      );
      // A per-frame jump this big means it teleported instead of easing, which
      // would make the measurement above vacuous.
      assert(
        interference.maxStep < 200,
        `the probe element snapped (${interference.maxStep}px in one frame) rather than easing`,
      );

      const wireAfter = await tabA.evaluate<WireReport | null>(WIRE);
      console.log(
        `• watcher re-sent elements: ${wireAfter?.sent.elements ?? "?"} frame(s), ${wireAfter?.sent.liveElements ?? "?"} of them live (live must be 0)`,
      );
      console.log(
        `• last re-sent payload: ${JSON.stringify(wireAfter?.lastSentElements)}`,
      );
      assert(
        wireAfter?.sent.liveElements === 0,
        "eased geometry was re-broadcast; the frame loop is leaking into the sync diff",
      );

      // 6. the remote cursor wears the peer's tool
      console.log("• remote cursor follows the peer's tool:");
      probe.presence(700, 380, "selection");
      await sleep(500);

      const tools = ["selection", "hand", "rectangle", "text", "eraser"];
      const signatures: { tool: string; count: number; hash: string }[] = [];
      for (const tool of tools) {
        probe.presence(700, 380, tool);
        await sleep(200);
        const signature = await tabA.evaluate<CursorSignature | null>(
          CURSOR_SIGNATURE,
        );
        assert(signature, "interactive canvas is readable");
        assert(
          signature.count > 0,
          `no cursor was painted for the ${tool} tool`,
        );
        signatures.push({ tool, ...signature });
        console.log(
          `  ${tool.padEnd(10)} ${signature.count} px  ${signature.hash}  at ${signature.at.join(",")}`,
        );
      }

      // Redrawing the same tool must land on the same pixels, otherwise the
      // hashes below would differ for a reason other than the glyph.
      probe.presence(700, 380, tools[0]!);
      await sleep(200);
      const repeat = await tabA.evaluate<CursorSignature | null>(
        CURSOR_SIGNATURE,
      );
      assert(
        repeat?.hash === signatures[0]!.hash,
        "the same tool drew two different cursors; the hash is unstable",
      );
      assert(
        new Set(signatures.map((entry) => entry.hash)).size === tools.length,
        `tools share a cursor glyph: ${JSON.stringify(signatures)}`,
      );

      const wireTools = await tabA.evaluate<WireReport | null>(WIRE);
      const receivedTool = (
        wireTools?.lastReceivedPresence as
          { pointer?: { tool?: string } } | undefined
      )?.pointer?.tool;
      console.log(`• tool on the wire: ${receivedTool}`);

      // 7. the minimap
      console.log("• minimap:");
      // Two elements far apart, so the map has a real extent to fit and its
      // element rectangles have something to correspond to.
      probe.sendElements([
        probeRect("map-a", 0, 0, 1),
        probeRect("map-b", 900, 600, 1),
      ]);
      await sleep(500);

      const minimap = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(minimap, "the minimap probe ran");
      assert(minimap.map, "the minimap did not render a map");
      assert(minimap.open, "the minimap is open by default");
      assert(minimap.toggle, "the minimap has no toggle");
      assert(
        minimap.elements >= 2,
        `the minimap drew ${minimap.elements} element boxes for a board with 2 elements`,
      );
      assert(minimap.viewport, "the minimap did not draw a viewport rectangle");
      console.log(
        `  map ${minimap.map.width}×${minimap.map.height} at ${minimap.map.x},${minimap.map.y} · ${minimap.elements} elements · viewport ${JSON.stringify(minimap.viewport)}`,
      );
      console.log(
        `  paint: elements ${minimap.paint.element} · viewport ${minimap.paint.viewport}`,
      );
      // A token-mapped utility that never generated would silently paint black.
      assert(
        minimap.paint.element === "rgb(148, 148, 142)",
        `minimap elements should paint in textMuted, not ${minimap.paint.element}`,
      );
      assert(
        minimap.paint.viewport === "rgb(17, 17, 17)",
        `the minimap viewport should stroke in selection, not ${minimap.paint.viewport}`,
      );

      for (const island of minimap.islands) {
        assert(
          !overlaps(minimap.map!, island) && !overlaps(minimap.toggle!, island),
          `the minimap covers a canvas island at ${JSON.stringify(island)}`,
        );
      }
      console.log(
        `  clears ${minimap.islands.length} canvas island(s) at the canvas corners`,
      );

      // Clicking up and to the right of the middle must move the viewport that
      // way. The map re-fits on every change, so this checks direction rather
      // than an exact pixel.
      const start = minimap.viewport!;
      await tabA.click(
        minimap.map!.x + Math.round(minimap.map!.width * 0.8),
        minimap.map!.y + Math.round(minimap.map!.height * 0.2),
      );
      await sleep(300);
      const moved = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(moved?.viewport, "the minimap lost its viewport after a click");
      const dx =
        moved.viewport.x +
        moved.viewport.width / 2 -
        (start.x + start.width / 2);
      const dy =
        moved.viewport.y +
        moved.viewport.height / 2 -
        (start.y + start.height / 2);
      console.log(
        `  clicking up-right moved the viewport ${Math.round(dx)}px right, ${Math.round(dy)}px up`,
      );
      assert(
        dx > 4 && dy < -4,
        `clicking up-right on the minimap should move the viewport up-right; it moved (${dx}, ${dy})`,
      );

      // The on/off switch is a preference, and it is remembered.
      const togglePoint = {
        x: minimap.toggle!.x + minimap.toggle!.width / 2,
        y: minimap.toggle!.y + minimap.toggle!.height / 2,
      };
      await tabA.click(togglePoint.x, togglePoint.y);
      await sleep(250);
      const closed = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(
        closed && !closed.open && !closed.map,
        "the toggle did not close the minimap",
      );
      assert(
        closed.stored === "false",
        `closing the minimap should persist the choice; stored: ${closed.stored}`,
      );

      // ...and it survives a reload, which is the point of storing it.
      await tabA.goto(url);
      await waitForCanvas(tabA);
      await waitForLive(tabA, "tab A (reloaded)");
      await sleep(300);
      const reloaded = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(
        reloaded && !reloaded.open && !reloaded.map,
        "the minimap reopened itself after a reload; the preference was not read back",
      );
      console.log("  stays closed across a reload");

      await tabA.click(togglePoint.x, togglePoint.y);
      await sleep(250);
      const reopened = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(
        reopened?.open && reopened.map,
        "the toggle did not reopen the minimap",
      );
      console.log("  toggle hides, reopens, and remembers the choice");

      // 8. following somebody
      //
      // The canvas's own avatar list sets `userToFollow`; on its own that only
      // draws a badge, because the viewport has to be relayed. This checks the
      // relay: the followed tab pushes what it can see, the follower adopts it,
      // and both entry points (canvas avatar, header chip) work.
      console.log("• follow mode:");

      const tabFollow = await Tab.open(debugPort, url);
      tabs.push(tabFollow);
      await waitForCanvas(tabFollow);
      await waitForLive(tabFollow, "follow tab");

      // A tab only becomes a drawn collaborator once it has said something, so
      // move its pointer before expecting an avatar for it.
      await tabFollow.bringToFront();
      for (const [x, y] of [
        [500, 300],
        [560, 340],
      ]) {
        await tabFollow.mouseMove(x, y);
        await sleep(80);
      }
      await sleep(300);

      const FOLLOW_BADGE = `(() => {
        const badge = document.querySelector(".follow-mode__badge");
        return badge ? badge.textContent : null;
      })()`;
      const FOLLOWED_CHIP = `document.querySelector('[aria-pressed="true"][aria-label^="Stop following"]')?.getAttribute("aria-label") ?? null`;

      // Pan the tab that will be followed, so the two views genuinely differ.
      const mapFollow = await tabFollow.evaluate<MinimapReport | null>(MINIMAP);
      assert(mapFollow?.map, "the followed tab has no minimap to pan with");
      await tabFollow.click(
        mapFollow.map.x + Math.round(mapFollow.map.width * 0.15),
        mapFollow.map.y + Math.round(mapFollow.map.height * 0.85),
      );
      await sleep(400);

      const them = await tabFollow.evaluate<MinimapReport | null>(MINIMAP);
      const us = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(them?.viewport && us?.viewport, "both tabs have a viewport");

      const before = viewportGap(us.viewport, them.viewport);
      console.log(`  viewports start ${before} map px apart`);
      assert(
        before > 10,
        `the tabs look at the same place (${before}px apart), so following cannot be observed`,
      );

      await tabA.bringToFront();
      const avatars = await tabA.evaluate<number>(
        `document.querySelectorAll(".UserList .Avatar").length`,
      );
      assert(
        avatars > 0,
        "tab A has no collaborator avatar in the canvas, so the canvas's own follow affordance is missing",
      );

      // Follow by name, from the members panel. The panel replaced the header
      // chips, and the canvas's avatar row has no per-person label to aim at, so
      // this is the deterministic entry point.
      const identityFollow = await tabFollow.evaluate<{
        userId: string;
        name: string;
      } | null>(IDENTITY);
      assert(identityFollow, "the followed tab has an identity");

      const openedFollowPanel = await tabA.evaluate<string>(
        `(() => {
          const trigger = document.querySelector('[aria-haspopup="dialog"]');
          if (!trigger) return "no trigger";
          trigger.click();
          return "opened";
        })()`,
      );
      assert(
        openedFollowPanel === "opened",
        `opening the members panel: ${openedFollowPanel}`,
      );
      await sleep(250);

      const clicked = await tabA.evaluate<string>(
        `(() => {
          const wanted = ${JSON.stringify(`Follow ${identityFollow.name}`)};
          const chip = [...document.querySelectorAll('[aria-label]')].find(
            (node) => node.getAttribute("aria-label") === wanted,
          );
          if (!chip) return "no chip";
          chip.click();
          return "clicked";
        })()`,
      );
      assert(clicked === "clicked", `clicking the follow control: ${clicked}`);
      await sleep(900);

      const badge = await tabA.evaluate<string | null>(FOLLOW_BADGE);
      console.log(`  badge: ${JSON.stringify(badge)}`);
      assert(
        typeof badge === "string" && badge.includes(identityFollow.name),
        `no "Following" badge for ${identityFollow.name} appeared: ${badge}`,
      );

      const chip = await tabA.evaluate<string | null>(FOLLOWED_CHIP);
      assert(
        typeof chip === "string",
        `the header chip did not show the followed person: ${chip}`,
      );
      console.log(`  chip: ${chip}`);

      const adopted = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(adopted?.viewport && them.viewport, "tab A has a viewport");
      const afterFollow = viewportGap(adopted.viewport, them.viewport);
      console.log(`  after following: ${afterFollow} map px apart`);
      assert(
        afterFollow <= 4,
        `following did not adopt the other person's viewport (${afterFollow}px apart)`,
      );

      // ...and it keeps up while they keep moving.
      await tabFollow.bringToFront();
      await tabFollow.click(
        mapFollow.map.x + Math.round(mapFollow.map.width * 0.85),
        mapFollow.map.y + Math.round(mapFollow.map.height * 0.2),
      );
      await sleep(600);
      const themMoved = await tabFollow.evaluate<MinimapReport | null>(MINIMAP);
      await tabA.bringToFront();
      await sleep(400);
      const usMoved = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(
        themMoved?.viewport && usMoved?.viewport,
        "both tabs have a viewport",
      );
      const tracking = viewportGap(usMoved.viewport, themMoved.viewport);
      console.log(`  after they pan again: ${tracking} map px apart`);
      assert(
        tracking <= 4,
        `the follower stopped tracking the panned viewport (${tracking}px apart)`,
      );

      // Clicking the same control again stops it, badge and all.
      await tabA.evaluate(
        `document.querySelector('[aria-pressed="true"][aria-label^="Stop following"]')?.click()`,
      );
      await sleep(400);
      const stoppedBadge = await tabA.evaluate<string | null>(FOLLOW_BADGE);
      assert(
        stoppedBadge === null,
        `the "Following" badge survived stopping: ${stoppedBadge}`,
      );

      // Close the panel so later steps click a bare canvas.
      await tabA.evaluate(
        `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`,
      );

      await tabFollow.bringToFront();
      console.log("  follows, tracks, and stops");

      tabFollow.close();
      await sleep(400);

      // 8b. the follower's own scroll is eased, not snapped per packet
      //
      // Measured against a controlled cadence: the probe is the only
      // collaborator left, so its avatar is the one to click, and it can push a
      // viewport exactly as often as a real pan does (60ms). The follower must
      // move on nearly every frame in between, rather than jumping once per
      // packet and standing still.
      await tabA.bringToFront();
      await sleep(300);

      const onlyAvatar = await tabA.evaluate<number>(
        `document.querySelectorAll(".UserList .Avatar").length`,
      );
      assert(
        onlyAvatar === 1,
        `expected the probe to be the only collaborator left, saw ${onlyAvatar}`,
      );
      await tabA.evaluate(
        `document.querySelector(".UserList .Avatar").click()`,
      );
      await sleep(500);

      const smoothBadge = await tabA.evaluate<string | null>(FOLLOW_BADGE);
      assert(
        typeof smoothBadge === "string",
        `following the probe peer did not start: ${smoothBadge}`,
      );

      // Warm-up: the first view of a person snaps (and sets the zoom), so it
      // must land outside the measurement window.
      probe.sendViewport({ x: 0, y: 0, width: 900, height: 600 });
      await sleep(600);

      const sampling = tabA.evaluate<CursorSample[]>(sampleViewport(1100));
      let viewX = 0;
      for (let index = 0; index < 12; index++) {
        viewX += 150;
        probe.sendViewport({ x: viewX, y: 0, width: 900, height: 600 });
        await sleep(60);
      }
      const viewportStats = summarize(await sampling);
      console.log(`  follower viewport: ${JSON.stringify(viewportStats)}`);
      assert(
        viewportStats.frames > 20,
        `only ${viewportStats.frames} frames were sampled from the follower`,
      );
      // Snapped-per-packet looks like this: one frame moves ~20px and the next
      // two are dead still, so more than half the frames are stalled.
      assert(
        viewportStats.stalled < 0.5,
        `the follower's viewport stood still on ${Math.round(
          viewportStats.stalled * 100,
        )}% of frames: it is snapping per packet instead of easing`,
      );
      assert(
        viewportStats.maxStep <= 12,
        `the follower jumped ${viewportStats.maxStep} map px in one frame; steppy`,
      );
      console.log("  the follower eases between packets");

      // ...and once stopped, a viewport that still arrives is ignored rather
      // than applied. Checked here because the probe can push one on demand.
      const parked = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      await tabA.evaluate(
        `document.querySelector(".follow-mode__disconnect-btn")?.click()`,
      );
      await sleep(300);

      probe.sendViewport({ x: 5000, y: 5000, width: 900, height: 600 });
      await sleep(700);

      const stillParked = await tabA.evaluate<MinimapReport | null>(MINIMAP);
      assert(parked?.viewport && stillParked?.viewport, "tab A has a viewport");
      const drift = viewportGap(parked.viewport, stillParked.viewport);
      console.log(`  a push after stopping moved it ${drift} map px`);
      assert(
        drift < 1,
        `tab A moved ${drift} map px for a viewport it no longer follows`,
      );

      // 8. a library item travels as ordinary elements
      //
      // A library is a personal palette: importing a `.excalidrawlib` fills your
      // sidebar and nothing else. What makes it collaborative is that inserting
      // an item *copies* it into the scene with fresh ids, so it reaches the
      // other people as plain elements and they need no library at all. This
      // tab A has been open since before the palette existed, so it is exactly
      // that: a user without the library.
      console.log("• library import:");

      // Reload first, so tab A is at a default viewport *and* was loaded while
      // the palette did not exist yet — that is the "user without the library"
      // this scenario is about. Persisting the palette rewrites localStorage for
      // the whole browser, so this cannot happen after the seed.
      await tabA.goto(url);
      await waitForCanvas(tabA);
      await waitForLive(tabA, "tab A (reloaded before the import)");
      await sleep(300);

      const libraryKey = "qqdraw-library-v1";
      // Seeded in the legacy v1 shape (a bare list of element arrays) on
      // purpose: the canvas migrates it, which also proves the host app wrote
      // the palette back out after reading it. The same stamp is seeded twice,
      // because palettes saved before imports became idempotent accumulated
      // copies — the host has to collapse them, not keep showing both.
      const seeded = JSON.stringify({
        libraryItems: [
          [probeRect("lib-box", 0, 0, 1)],
          [probeRect("lib-box", 0, 0, 1)],
        ],
      });
      await tabA.evaluate(
        `window.localStorage.setItem(${JSON.stringify(libraryKey)}, ${JSON.stringify(seeded)})`,
      );

      const tabLib = await Tab.open(debugPort, url);
      tabs.push(tabLib);
      await waitForCanvas(tabLib);
      await waitForLive(tabLib, "library tab");

      const openLibrary = `(() => {
        const trigger = document.querySelector(".default-sidebar-trigger");
        const label = trigger?.closest("label");
        if (!label) return "no trigger";
        label.click();
        return "clicked";
      })()`;
      const countUnits = `document.querySelectorAll(".library-unit__dragger").length`;

      const triggerState = await tabLib.evaluate<string>(openLibrary);
      assert(
        triggerState === "clicked",
        `the library trigger was not found in the canvas UI: ${triggerState}`,
      );

      let units = 0;
      for (let attempt = 0; attempt < 40; attempt++) {
        units = await tabLib.evaluate<number>(countUnits);
        if (units > 0) break;
        await sleep(150);
      }
      assert(
        units === 1,
        `the seeded palette should collapse to one stamp, it shows ${units} items`,
      );

      const stored = await tabLib.evaluate<string | null>(
        `window.localStorage.getItem(${JSON.stringify(libraryKey)})`,
      );
      const storedItems = stored
        ? (JSON.parse(stored) as { libraryItems: { id?: string }[] })
            .libraryItems
        : [];
      assert(
        typeof storedItems[0]?.id === "string",
        `the palette was not written back in its v2 shape: ${stored?.slice(0, 120)}`,
      );
      assert(
        storedItems.length === 1,
        `the duplicated stamp was written back ${storedItems.length} times`,
      );
      console.log("  imported, migrated, de-duplicated, and remembered");

      const beforeInsert = await redPixels(tabA);

      await tabLib.bringToFront();
      const inserted = await tabLib.evaluate<string | null>(
        `(() => {
          const unit = document.querySelector(".library-unit__dragger");
          if (!unit) return "no item";
          unit.click();
          return "inserted";
        })()`,
      );
      assert(inserted === "inserted", `clicking the library item: ${inserted}`);
      await sleep(700);

      const wireLib = await tabLib.evaluate<WireReport | null>(WIRE);
      console.log(
        `  inserting sent ${wireLib?.sent.liveElements ?? "?"} live element(s)`,
      );
      assert(
        (wireLib?.sent.liveElements ?? 0) > 0,
        "inserting a library item sent nothing to the other people; the palette is local but the insert is not",
      );

      await tabA.bringToFront();
      await sleep(700);
      const afterInsert = await redPixels(tabA);
      console.log(`  tab A pixels: ${beforeInsert} → ${afterInsert}`);
      assert(
        afterInsert > beforeInsert,
        "tab A never drew the library item: it is the user *without* the library, so it must arrive as plain elements",
      );
      console.log("  the tab without the library drew it anyway");

      // ...and it stays that way: a palette is the reader's own. Checked last,
      // because opening this tab's sidebar would narrow the canvas above.
      await tabA.evaluate(openLibrary);
      await sleep(500);
      const otherUnits = await tabA.evaluate<number>(countUnits);
      assert(
        otherUnits === 0,
        `tab A should not have the other person's library, it shows ${otherUnits} items`,
      );
      console.log("  the other tab still has no library, by design");

      // 9. the board chrome is ours
      //
      // qqdraw is a fork of Excalidraw and the landing page says so, but inside
      // the board there should be no upstream branding and no way out to their
      // docs, libraries, or community: the library is import-only. Provenance
      // lives in the fork's README/FORK.md, not in the product UI.
      console.log("• board chrome:");
      await tabLib.bringToFront();
      await sleep(300);

      // The sidebar may have been dismissed by the insert above; make sure it
      // is open before reading its dropdown (a closed sidebar renders nothing).
      const libraryOpenState = `(() => {
        if (document.querySelector(".library-menu-items-container")) {
          return "open";
        }
        if (document.querySelector(".layer-ui__library-message")) {
          return "loading";
        }
        return "closed";
      })()`;

      if ((await tabLib.evaluate<string>(libraryOpenState)) === "closed") {
        const reopened = await tabLib.evaluate<string>(`(() => {
          const label = document
            .querySelector(".default-sidebar-trigger")
            ?.closest("label");
          if (!label) return "no trigger";
          label.click();
          return "clicked";
        })()`);
        assert(reopened === "clicked", `re-opening the library: ${reopened}`);
      }

      for (let attempt = 0; attempt < 30; attempt++) {
        if (
          (await tabLib.evaluate<string>(libraryOpenState)) === "open" &&
          (await tabLib.evaluate<boolean>(
            `!!document.querySelector(".library-menu-dropdown-container")`,
          ))
        ) {
          break;
        }
        await sleep(150);
      }

      const libraryTrigger = await tabLib.evaluate<string>(`(() => {
        const container = document.querySelector(
          ".library-menu-dropdown-container",
        );
        if (!container) return "no library dropdown";
        const trigger = container.querySelector(
          '[data-testid="dropdown-menu-button"]',
        );
        if (!trigger) return "no trigger";
        trigger.click();
        return "clicked";
      })()`);
      assert(
        libraryTrigger === "clicked",
        `plumbing the library dropdown: ${libraryTrigger}`,
      );
      await sleep(400);

      const libraryMenu = await tabLib.evaluate<{
        browse: boolean;
        items: string[];
        hrefs: string[];
      }>(`(() => {
        const container = document.querySelector(
          ".library-menu-dropdown-container",
        );
        const menu = container?.querySelector(".dropdown-menu");
        return {
          browse: !!document.querySelector(".library-menu-browse-button"),
          items: [...(menu?.querySelectorAll(".dropdown-menu-item") ?? [])].map(
            (el) => (el.textContent ?? "").trim(),
          ),
          hrefs: [...(menu?.querySelectorAll("a[href]") ?? [])].map(
            (a) => a.getAttribute("href") ?? "",
          ),
        };
      })()`);
      console.log(
        `  library menu: ${libraryMenu.items.join(" · ") || "empty"}`,
      );
      assert(
        !libraryMenu.browse,
        'the library still offers a "browse libraries" button',
      );
      assert(
        libraryMenu.items.some((item) => /open/i.test(item)),
        `the library dropdown lost its file import: ${libraryMenu.items.join(", ")}`,
      );
      assert(
        !libraryMenu.items.some((item) => /publish/i.test(item)),
        `the library dropdown still offers publishing: ${libraryMenu.items.join(", ")}`,
      );
      assert(
        libraryMenu.hrefs.every((href) => !/excalidraw|discord/i.test(href)),
        `the library dropdown links upstream: ${libraryMenu.hrefs.join(", ")}`,
      );

      // Close the library dropdown, then look at the canvas menu and its help
      // dialog, which are the two other places upstream links lived.
      await tabLib.evaluate(`document.body.click()`);
      await sleep(300);

      const menuOpened = await tabLib.evaluate<string>(`(() => {
        const trigger = document.querySelector(
          '[data-testid="main-menu-trigger"]',
        );
        if (!trigger) return "no trigger";
        trigger.click();
        return "open";
      })()`);
      assert(menuOpened === "open", "the main menu trigger was not found");
      await sleep(400);

      const mainMenu = await tabLib.evaluate<{
        text: string;
        hrefs: string[];
      }>(`(() => {
        const menu = [...document.querySelectorAll(".dropdown-menu")].find(
          (el) => !el.classList.contains("library-menu"),
        );
        return {
          text: (menu?.textContent ?? "").trim(),
          hrefs: [...(menu?.querySelectorAll("a[href]") ?? [])].map(
            (a) => a.getAttribute("href") ?? "",
          ),
        };
      })()`);
      console.log(`  main menu links: ${mainMenu.hrefs.length}`);
      assert(
        /help/i.test(mainMenu.text),
        `the canvas menu did not open: ${mainMenu.text.slice(0, 160)}`,
      );
      assert(
        !/excalidraw links/i.test(mainMenu.text),
        `the main menu still groups upstream links: ${mainMenu.text.slice(0, 160)}`,
      );
      assert(
        mainMenu.hrefs.every(
          (href) => !/excalidraw|discord|x\.com/i.test(href),
        ),
        `the main menu still links upstream: ${mainMenu.hrefs.join(", ")}`,
      );

      const helpOpened = await tabLib.evaluate<string>(`(() => {
        const item = [...document.querySelectorAll(".dropdown-menu-item")].find(
          (el) => (el.getAttribute("aria-label") ?? "") === "Help",
        );
        if (!item) return "no help item";
        item.click();
        return "clicked";
      })()`);
      assert(helpOpened === "clicked", `the help menu item: ${helpOpened}`);
      await sleep(500);

      const helpDialog = await tabLib.evaluate<{
        title: string;
        hrefs: string[];
      }>(`(() => {
        const dialog = document.querySelector(".HelpDialog");
        return {
          title: (dialog?.querySelector(".Dialog__title")?.textContent ?? "").trim(),
          hrefs: [...(dialog?.querySelectorAll("a[href]") ?? [])].map(
            (a) => a.getAttribute("href") ?? "",
          ),
        };
      })()`);
      console.log(
        `  help dialog: ${helpDialog.title || "missing"} · ${helpDialog.hrefs.length} link(s)`,
      );
      assert(helpDialog.title !== "", "the help dialog did not open");
      assert(
        helpDialog.hrefs.length === 0,
        `the help dialog still links out: ${helpDialog.hrefs.join(", ")}`,
      );
      await tabLib.evaluate(
        `document.querySelector(".Dialog__close")?.click()`,
      );
      await sleep(300);
      console.log(
        "  no upstream links in the library, the menu, or the help dialog",
      );

      // The bottom-right corner is the app's: our shortcut-sheet button stands in
      // for Excalidraw's help island, on the same 28px grid as the minimap. The
      // forward is the one coupling left, so it is asserted rather than assumed.
      await tabLib.evaluate(
        `document.querySelector(".Modal__background")?.click()`,
      );
      await sleep(300);

      type CornerSize = { width: number; height: number } | null;
      const corner = await tabLib.evaluate<{
        vendorDisplay: string | null;
        minimap: CornerSize;
        help: CornerSize;
      }>(`(() => {
        const size = (el) => {
          if (!el) return null;
          const rect = el.getBoundingClientRect();
          return {
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        };
        const vendor = document.querySelector(".help-icon");
        return {
          vendorDisplay: vendor ? getComputedStyle(vendor).display : null,
          minimap: size(document.querySelector("[data-minimap-toggle]")),
          help: size(document.querySelector("[data-help-toggle]")),
        };
      })()`);
      assert(
        corner.minimap && corner.help,
        "the minimap toggle and the app's help button are both on the board",
      );
      assert(
        corner.vendorDisplay === "none",
        `Excalidraw's help island should be hidden, display=${corner.vendorDisplay}`,
      );
      assert(
        corner.help.width === corner.minimap.width &&
          corner.help.height === corner.minimap.height,
        `the corner controls differ in size: ${JSON.stringify(corner)}`,
      );

      const helpClicked = await tabLib.evaluate<string>(`(() => {
        const button = document.querySelector("[data-help-toggle]");
        if (!button) return "missing";
        button.click();
        return "clicked";
      })()`);
      assert(helpClicked === "clicked", `the app help button: ${helpClicked}`);
      await sleep(500);
      const appHelpOpen = await tabLib.evaluate<boolean>(
        `!!document.querySelector(".HelpDialog")`,
      );
      assert(
        appHelpOpen,
        "the app's help button did not open the shortcut sheet",
      );
      await tabLib.evaluate(
        `document.querySelector(".Modal__background")?.click()`,
      );
      await sleep(300);
      console.log(
        `  corner: minimap ${corner.minimap!.width}×${corner.minimap!.height} · ` +
          `help ${corner.help!.width}×${corner.help!.height} · vendor trigger hidden`,
      );

      tabLib.close();

      // 10. the canvas background is selectable, and remembered
      //
      // A fresh, empty board, because the count below reads every non-paper
      // pixel on the static canvas: with no elements, that is only the grid.
      console.log("• canvas background:");

      const gridCreated = await fetch(`${API}/api/boards`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ title: "Canvas background" }),
      });
      assert(
        gridCreated.status === 201,
        `POST /api/boards returned ${gridCreated.status}`,
      );
      const gridBoardId = ((await gridCreated.json()) as { id: string }).id;
      extraBoards.push(gridBoardId);

      doors.push(await HostDoor.open(gridBoardId, cookie));

      const gridTab = await Tab.open(debugPort, `${WEB}/b/${gridBoardId}`);
      tabs.push(gridTab);
      await waitForCanvas(gridTab);
      await waitForLive(gridTab, "grid tab");
      await gridTab.bringToFront();
      await sleep(400);

      // Whatever chrome the board mounts — empty state included — must not lead
      // out to the upstream project. Upstream's welcome screen is gated on a flag
      // our host never turns on, so scan the live page instead of a named panel.
      const upstreamLinks = await gridTab.evaluate<{
        welcome: boolean;
        hrefs: string[];
      }>(`(() => {
        const screen = document.querySelector(".welcome-screen-center");
        return {
          welcome: !!screen,
          hrefs: [...document.querySelectorAll("a[href]")]
            .map((a) => a.getAttribute("href") ?? "")
            .filter((href) =>
              /excalidraw|discord\\.gg|x\\.com\\/excalidraw/i.test(href),
            ),
        };
      })()`);
      console.log(
        `  upstream links on a fresh board: ${upstreamLinks.hrefs.length}${
          upstreamLinks.welcome ? " (welcome screen showing)" : ""
        }`,
      );
      assert(
        upstreamLinks.hrefs.length === 0,
        `the board links upstream: ${upstreamLinks.hrefs.join(", ")}`,
      );

      const openMenu = `(() => {
        const trigger = document.querySelector('[data-testid="main-menu-trigger"]');
        if (!trigger) return "no trigger";
        trigger.click();
        return "open";
      })()`;
      assert(
        (await gridTab.evaluate<string>(openMenu)) === "open",
        "the main menu trigger was not found in the canvas UI",
      );
      await sleep(300);

      // The user asked for this *after* "Canvas background": check the order in
      // the DOM, not just that both exist.
      const controlOrder = await gridTab.evaluate<string>(`(() => {
        const background = document.querySelector(
          '[data-testid="canvas-background-label"]',
        );
        const grid = document.querySelector('[data-testid="canvas-grid-label"]');
        if (!background || !grid) return "missing";
        return background.compareDocumentPosition(grid) &
          Node.DOCUMENT_POSITION_FOLLOWING
          ? "after"
          : "before";
      })()`);
      assert(
        controlOrder === "after",
        `the grid control should follow "Canvas background" in the menu; it is ${controlOrder}`,
      );

      const choose = (choice: "plain" | "dots" | "grid") => `(() => {
        const input = document.querySelector(
          '[data-testid="grid-style-${choice}"]',
        );
        if (!input) return "missing";
        input.click();
        return "clicked";
      })()`;

      const measure = async (): Promise<GridInk> => {
        await sleep(400);
        const report = await gridTab.evaluate<GridInk | null>(GRID_INK);
        assert(report, "the static canvas is not readable");
        return report;
      };

      assert(
        (await gridTab.evaluate<string>(choose("plain"))) === "clicked",
        "the Plain option is not in the menu",
      );
      const plain = await measure();
      console.log(`  plain: ${plain.ink} grid px`);
      assert(
        plain.ink < 100,
        `a plain canvas should be bare paper, but it painted ${plain.ink} grid px`,
      );

      assert(
        (await gridTab.evaluate<string>(choose("dots"))) === "clicked",
        "the Dots option is not in the menu",
      );
      const dots = await measure();
      console.log(
        `  dots: ${dots.ink} grid px · ${dots.pitch}px pitch · ${dots.dotSize}px dots`,
      );
      assert(
        dots.ink > 2000,
        `a dotted canvas painted too little to be a lattice: ${dots.ink} px`,
      );
      // The gallery's `.grid-surface` is a 24px tile with a 2px dot; the canvas
      // is supposed to be the same paper, not a 20px rules lattice with dots on
      // it. Half a pixel of slack covers the scroll offset landing off-grid.
      assert(
        dots.pitch !== null && Math.abs(dots.pitch - 24) <= 0.5,
        `the dot lattice should be the gallery's 24px tile, measured ${dots.pitch}px`,
      );
      assert(
        dots.dotSize !== null && dots.dotSize >= 1.5 && dots.dotSize <= 3,
        `dots should be about 2px across, measured ${dots.dotSize}px`,
      );

      assert(
        (await gridTab.evaluate<string>(choose("grid"))) === "clicked",
        "the Grid option is not in the menu",
      );
      const grid = await measure();
      console.log(`  grid: ${grid.ink} grid px`);
      // Dots are a 24px tile of 2px dots; dashed rules on a 20px lattice are an
      // order of magnitude denser. Requiring several times the ink is what says
      // the two styles really are different textures.
      assert(
        grid.ink > dots.ink * 3,
        `rules should be far denser than dots (${grid.ink} vs ${dots.ink} px)`,
      );

      const storedGrid = await gridTab.evaluate<string | null>(
        `window.localStorage.getItem("qqdraw-canvas-grid-v1")`,
      );
      assert(
        storedGrid !== null,
        "choosing a canvas background wrote nothing to storage",
      );
      const storedChoice = JSON.parse(storedGrid) as {
        enabled?: boolean;
        style?: string;
      };
      assert(
        storedChoice.enabled === true && storedChoice.style === "lines",
        `the choice was not remembered as a grid: ${storedGrid}`,
      );

      // Remembering a lattice is the interesting case: it is the field the
      // canvas fork adds, and the one a reload could silently drop.
      assert(
        (await gridTab.evaluate<string>(choose("dots"))) === "clicked",
        "the Dots option is not in the menu",
      );
      await sleep(400);

      await gridTab.goto(`${WEB}/b/${gridBoardId}`);
      await waitForCanvas(gridTab);
      await waitForLive(gridTab, "grid tab (reloaded)");
      await gridTab.bringToFront();

      const afterReload = await measure();
      console.log(`  after a reload: ${afterReload.ink} grid px`);
      assert(
        Math.abs(afterReload.ink - dots.ink) < dots.ink * 0.3,
        `the dots did not survive a reload (${afterReload.ink} vs ${dots.ink} px)`,
      );

      // ...and the control reflects it, not just the pixels.
      assert(
        (await gridTab.evaluate<string>(openMenu)) === "open",
        "the main menu trigger was not found after a reload",
      );
      await sleep(300);
      const activeChoice = await gridTab.evaluate<string>(`(() => {
        const checked = document.querySelector(
          '.dropdown-menu input[type="radio"]:checked',
        );
        return checked ? checked.getAttribute("data-testid") : "none";
      })()`);
      assert(
        activeChoice === "grid-style-dots",
        `the control re-opened on "${activeChoice}" instead of the remembered dots`,
      );
      console.log("  plain, dots, and rules; remembered across a reload");

      gridTab.close();
    } finally {
      probe.close();
    }

    console.log("\n✓ Presence verified in a real browser");
  } finally {
    for (const door of doors) door.close();
    for (const tab of tabs) tab.close();
    chrome?.kill();
    for (const process of started) process.kill();
    if (boardId) {
      await fetch(`${API}/api/boards/${boardId}`, {
        method: "DELETE",
        headers: cookie ? { cookie } : {},
      }).catch(() => {});
    }

    for (const extra of extraBoards) {
      await fetch(`${API}/api/boards/${extra}`, {
        method: "DELETE",
        headers: cookie ? { cookie } : {},
      }).catch(() => {});
    }
  }
}

await main();
