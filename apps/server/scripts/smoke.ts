/**
 * End-to-end smoke test: boots the API on a scratch port, drives two
 * WebSocket clients through a collaborative session, and checks that the
 * snapshot reaches Postgres.
 *
 *   bun run smoke
 */
import postgres from "postgres";
import type {
  ClientMessage,
  SceneElement,
  SceneFile,
  ServerMessage,
} from "@qqdraw/shared";

const PORT = Number(process.env.SMOKE_PORT ?? 3987);
const BASE = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}/ws`;
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://qqdraw:qqdraw@localhost:5432/qqdraw";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type Waiter = {
  label: string;
  predicate: (message: ServerMessage) => boolean;
  resolve: (message: ServerMessage) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

class TestSocket {
  readonly messages: ServerMessage[] = [];
  private readonly waiters: Waiter[] = [];
  private readonly listeners: ((message: ServerMessage) => void)[] = [];
  readonly ws: WebSocket;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      this.messages.push(message);

      for (const listener of [...this.listeners]) listener(message);

      for (const waiter of [...this.waiters]) {
        if (!waiter.predicate(message)) continue;
        clearTimeout(waiter.timer);
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    };
  }

  static async connect(
    headers?: Record<string, string>,
  ): Promise<TestSocket> {
    // Bun's client accepts an options object, which is how a test presents a
    // session cookie to the upgrade the same way a browser would.
    const ws = headers
      ? new WebSocket(WS_URL, { headers })
      : new WebSocket(WS_URL);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("WebSocket failed to open"));
    });
    return new TestSocket(ws);
  }

  send(message: ClientMessage): void {
    this.ws.send(JSON.stringify(message));
  }

  waitFor(
    label: string,
    predicate: (message: ServerMessage) => boolean,
    timeoutMs = 3000,
  ): Promise<ServerMessage> {
    const existing = this.messages.find(predicate);
    if (existing) return Promise.resolve(existing);

    return new Promise<ServerMessage>((resolve, reject) => {
      const waiter: Waiter = {
        label,
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          reject(new Error(`Timed out waiting for "${label}"`));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  /** Every frame, for callers that react rather than wait — a door that admits. */
  onMessage(listener: (message: ServerMessage) => void): void {
    this.listeners.push(listener);
  }

  close(): void {
    this.ws.close();
  }
}

/**
 * The owner's own socket, standing at the door for one board.
 *
 * A guest no longer walks into a public board: it knocks, and the owner lets it
 * in. Most sockets below are deliberately anonymous — that is what makes two
 * tabs two cursors — so each board they open needs one signed-in connection to
 * answer, and the cookie is how the server resolves it to the board's owner.
 */
class Door {
  readonly socket: TestSocket;
  private admitting = false;

  private constructor(socket: TestSocket) {
    this.socket = socket;
  }

  static async open(boardId: string, cookie: string): Promise<Door> {
    const socket = await TestSocket.connect({ cookie });
    socket.send({ t: "hello", boardId, user: { userId: "door", name: "Door" } });
    await socket.waitFor("door welcome", (message) => message.t === "welcome");
    return new Door(socket);
  }

  /**
   * Admits everybody from here on — and anyone who knocked before this call,
   * whose request the welcome carried because the room did not exist yet.
   */
  admitAll(): void {
    if (this.admitting) return;
    this.admitting = true;

    this.socket.onMessage((message) => {
      if (message.t === "join-request") this.approve(message.request.socketId);
    });

    const welcome = this.socket.messages.find(
      (message): message is Extract<ServerMessage, { t: "welcome" }> =>
        message.t === "welcome",
    );
    for (const waiting of welcome?.requests ?? []) {
      this.approve(waiting.socketId);
    }
  }

  approve(socketId: string): void {
    this.socket.send({ t: "approve", socketId });
  }

  deny(socketId: string): void {
    this.socket.send({ t: "deny", socketId });
  }

  close(): void {
    this.socket.close();
  }
}

function element(
  id: string,
  version: number,
  versionNonce: number,
  extra: Record<string, unknown> = {},
): SceneElement {
  return {
    id,
    type: "rectangle",
    version,
    versionNonce,
    index: "a0",
    isDeleted: false,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    ...extra,
  };
}

type SignInResult = {
  cookie: string;
  user: { id: string; email: string; name: string };
};

/**
 * Sign in through the dev route and keep the cookie header, so the rest of the
 * test can act as that person exactly like a browser would.
 */
async function signIn(email: string, name: string): Promise<SignInResult> {
  const response = await fetch(`${BASE}/api/auth/dev`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, name }),
  });
  assert(
    response.status === 200,
    `POST /api/auth/dev returned ${response.status}`,
  );

  const setCookie = response.headers.getSetCookie()[0];
  assert(setCookie, "dev sign-in sets a cookie");
  const cookie = setCookie.split(";")[0]!;
  assert(
    cookie.startsWith("qqdraw_session="),
    `expected a session cookie, got ${cookie.slice(0, 32)}`,
  );

  const body = (await response.json()) as { user: SignInResult["user"] };
  return { cookie, user: body.user };
}

async function waitForServer(): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error("API did not become healthy in time");
}

async function main() {
  const server = Bun.spawn(["bun", "src/index.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    // The dev sign-in must not depend on the developer's `.env`: set it here so
    // `bun run smoke` behaves the same on a fresh checkout and in CI. The Google
    // credentials are deliberately fake: everything up to the code exchange is
    // testable without a Google account, and that is the security-critical half.
    env: {
      ...process.env,
      PORT: String(PORT),
      AUTH_DEV_BYPASS: "1",
      GOOGLE_CLIENT_ID: "smoke-client-id",
      GOOGLE_CLIENT_SECRET: "smoke-client-secret",
      WEB_URL: "http://localhost:3000",
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  const sql = postgres(DATABASE_URL, { max: 2, onnotice: () => {} });
  const sockets: TestSocket[] = [];
  let boardId: string | null = null;
  let settingsBefore: { default_board_visibility: string } | undefined;

  try {
    await waitForServer();
    console.log("• API is up");

    // The product default is private, but a stored settings row — written the
    // first time an administrator saves anything — wins over it. Pin the row for
    // the run and put it back in the `finally`, so this suite tests the rule it
    // is about rather than whatever the developer's database happens to hold.
    // An absent row needs no write: the deployment default already applies.
    const settingsRows = (await sql`
      select default_board_visibility from platform_settings where id = 'global'
    `) as unknown as { default_board_visibility: string }[];
    settingsBefore = settingsRows[0];
    await sql`
      update platform_settings set default_board_visibility = 'private'
      where id = 'global'
    `;

    // --- Accounts and ownership -------------------------------------------
    const anonymous = await fetch(`${BASE}/api/boards`);
    assert(
      anonymous.status === 401,
      `anonymous GET /api/boards returned ${anonymous.status}`,
    );

    const aliceAccount = await signIn("alice@smoke.test", "Alice");
    const bobAccount = await signIn("bob@smoke.test", "Bob");
    assert(
      aliceAccount.user.id !== bobAccount.user.id,
      "each email signs in as its own account",
    );
    console.log("• Dev sign-in issues sessions");

    // --- Google OAuth surface ---------------------------------------------
    const me = await fetch(`${BASE}/api/auth/me`);
    const meBody = (await me.json()) as {
      user: unknown;
      methods: { dev: boolean; google: boolean; googleClientId: string | null };
    };
    assert(meBody.user === null, "nobody is signed in yet");
    assert(meBody.methods.dev === true, "dev sign-in should be offered here");
    assert(
      meBody.methods.google === true,
      "google sign-in should be offered when the client is configured",
    );
    assert(
      meBody.methods.googleClientId === "smoke-client-id",
      "the public client id is reported for One Tap",
    );

    const authorize = await fetch(`${BASE}/api/auth/google`, {
      redirect: "manual",
    });
    assert(
      authorize.status === 302,
      `GET /api/auth/google returned ${authorize.status}`,
    );

    // One Tap is the same door with a signed token instead of a code. A forged
    // credential must be refused before any session is minted.
    const oneTap = await fetch(`${BASE}/api/auth/google/one-tap`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ credential: `${"a".repeat(30)}.b.c` }),
    });
    assert(
      oneTap.status === 401,
      `a forged One Tap credential returned ${oneTap.status}`,
    );

    const pending = authorize.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("qqdraw_oauth="));
    assert(pending, "the authorize step does not set the pending OAuth cookie");
    assert(
      /HttpOnly/i.test(pending),
      "the pending OAuth cookie must be HttpOnly",
    );

    const authorizeUrl = new URL(authorize.headers.get("location") ?? "");
    const state = authorizeUrl.searchParams.get("state") ?? "";

    assert(
      authorizeUrl.origin === "https://accounts.google.com",
      `authorize redirected to ${authorizeUrl.origin}`,
    );
    assert(
      authorizeUrl.searchParams.get("client_id") === "smoke-client-id",
      "authorize does not carry the client id",
    );
    assert(
      authorizeUrl.searchParams.get("response_type") === "code",
      "authorize is not an authorization-code flow",
    );
    assert(
      authorizeUrl.searchParams.get("code_challenge_method") === "S256",
      "authorize does not use PKCE S256",
    );
    assert(
      (authorizeUrl.searchParams.get("code_challenge") ?? "").length >= 43,
      "the PKCE challenge is too short to be real",
    );
    assert(
      (authorizeUrl.searchParams.get("scope") ?? "").includes("openid"),
      "authorize does not ask for an OpenID scope",
    );
    assert(state.length > 0, "authorize sent no state");
    assert(
      (authorizeUrl.searchParams.get("redirect_uri") ?? "").endsWith(
        "/api/auth/google/callback",
      ),
      "authorize points at the wrong callback",
    );

    // Where to land after signing in rides in the pending cookie, encoded, and
    // only a relative path survives — anything else would be an open redirect.
    const withNext = await fetch(`${BASE}/api/auth/google?next=/invite/abc`, {
      redirect: "manual",
    });
    const nextCookie = withNext.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("qqdraw_oauth="))!;
    assert(nextCookie, "a return path did not produce a pending cookie");
    const nextValue = nextCookie.split(";")[0]!.slice("qqdraw_oauth=".length);
    const nextParts = nextValue.split(".");
    assert(
      nextParts.length === 3,
      `the pending cookie should carry state, verifier and return path: ${nextValue}`,
    );
    assert(
      Buffer.from(nextParts[2]!, "base64url").toString() === "/invite/abc",
      "the return path was not carried through sign-in",
    );

    const absoluteNext = await fetch(
      `${BASE}/api/auth/google?next=https://evil.test/`,
      { redirect: "manual" },
    );
    const absoluteValue = absoluteNext.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("qqdraw_oauth="))!
      .split(";")[0]!
      .slice("qqdraw_oauth=".length);
    assert(
      Buffer.from(absoluteValue.split(".")[2]!, "base64url").toString() ===
        "/boards",
      "an absolute return path was not dropped",
    );

    // A callback carrying someone else's state must not sign anybody in, and
    // must not leave the pending cookie behind.
    const tampered = await fetch(
      `${BASE}/api/auth/google/callback?code=abc&state=tampered`,
      {
        redirect: "manual",
        headers: { cookie: pending.split(";")[0]! },
      },
    );
    assert(tampered.status === 302, `callback returned ${tampered.status}`);

    const treatedLocation = tampered.headers.get("location") ?? "";
    assert(
      treatedLocation.includes("auth=state"),
      `a tampered state was not rejected: ${treatedLocation}`,
    );

    const tamperedCookies = tampered.headers.getSetCookie();
    assert(
      !tamperedCookies.some((cookie) =>
        cookie.startsWith("qqdraw_session="),
      ),
      "a tampered callback issued a session",
    );
    assert(
      tamperedCookies.some(
        (cookie) =>
          cookie.startsWith("qqdraw_oauth=") && /Max-Age=0/i.test(cookie),
      ),
      "a tampered callback did not clear the pending cookie",
    );
    console.log("• OAuth surface: authorize redirect, PKCE, state rejection");

    // --- HTTP -------------------------------------------------------------
    const created = await fetch(`${BASE}/api/boards`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      // Explicitly public: this board is the one the rest of the suite joins as
      // a guest. The private-by-default rule has its own board below.
      body: JSON.stringify({ title: "Smoke test board", visibility: "public" }),
    });
    assert(created.status === 201, `POST /api/boards returned ${created.status}`);
    const board = (await created.json()) as { id: string; title: string };
    boardId = board.id;
    assert(board.title === "Smoke test board", "Board title round-trips");

    const listed = await fetch(`${BASE}/api/boards`, {
      headers: { cookie: aliceAccount.cookie },
    });
    const boards = (await listed.json()) as { id: string }[];
    assert(
      boards.some((entry) => entry.id === boardId),
      "New board appears in your own list",
    );

    // The whole point of tenancy: another account's gallery must not see it.
    const strangers = await fetch(`${BASE}/api/boards`, {
      headers: { cookie: bobAccount.cookie },
    });
    const strangerBoards = (await strangers.json()) as { id: string }[];
    assert(
      !strangerBoards.some((entry) => entry.id === boardId),
      "Another account's gallery does not list the board",
    );

    // ...and the board link still works without any account at all.
    const byLink = await fetch(`${BASE}/api/boards/${boardId}`);
    assert(
      byLink.status === 200,
      "A board link is still open to signed-out visitors",
    );

    const stolenRename = await fetch(`${BASE}/api/boards/${boardId}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: bobAccount.cookie,
      },
      body: JSON.stringify({ title: "Hijacked" }),
    });
    assert(
      stolenRename.status === 403,
      `non-owner PATCH returned ${stolenRename.status}`,
    );

    const anonymousRename = await fetch(`${BASE}/api/boards/${boardId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Nope" }),
    });
    assert(anonymousRename.status === 401, "anonymous PATCH is refused");

    const renamed = await fetch(`${BASE}/api/boards/${boardId}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ title: "Renamed board" }),
    });
    assert(renamed.status === 200, "PATCH renames the board");

    // An empty title is a valid submission from the create form; the API must
    // fall back to "Untitled board" rather than reject it.
    const blank = await fetch(`${BASE}/api/boards`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ title: "" }),
    });
    assert(blank.status === 201, `empty title returned ${blank.status}`);
    const blankBoard = (await blank.json()) as { id: string; title: string };
    assert(
      blankBoard.title === "Untitled board",
      "empty title falls back to the default",
    );
    const blankDelete = await fetch(`${BASE}/api/boards/${blankBoard.id}`, {
      method: "DELETE",
      headers: { cookie: aliceAccount.cookie },
    });
    assert(blankDelete.status === 200, "owner DELETE removes the board");

    console.log("• HTTP routes OK");

    // --- Visibility: public vs private -------------------------------------
    // A dedicated board, so the presence/merge assertions below keep the
    // original board public for the whole run.
    const scope = await fetch(`${BASE}/api/boards`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ title: "Visibility board" }),
    });
    assert(scope.status === 201, `visibility board POST ${scope.status}`);
    const scopeBoard = (await scope.json()) as {
      id: string;
      visibility: string;
      ownerId: string | null;
    };
    const scopeId = scopeBoard.id;
    assert(
      scopeBoard.visibility === "private",
      `new boards default to private, got ${scopeBoard.visibility}`,
    );
    assert(
      scopeBoard.ownerId === aliceAccount.user.id,
      "created board carries its owner",
    );

    // Private answers only its owner, which is the first half of the rule. The
    // rest of this block is about the public half — the knock queue — so the
    // board is opened explicitly. That is also proof that the link opens the
    // board because it was made public, not because of how it was created.
    const hiddenWhilePrivate = await fetch(`${BASE}/api/boards/${scopeId}`);
    assert(
      hiddenWhilePrivate.status === 404,
      `a default-private board answered a guest (${hiddenWhilePrivate.status})`,
    );

    const scopeToPublic = await fetch(`${BASE}/api/boards/${scopeId}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ visibility: "public" }),
    });
    assert(
      scopeToPublic.status === 200,
      `opening the default-private board returned ${scopeToPublic.status}`,
    );

    const publicGet = await fetch(`${BASE}/api/boards/${scopeId}`);
    assert(publicGet.status === 200, "a public board answers anyone");

    // A guest does not walk in: it knocks, and the owner answers. The rest of
    // the run opens a door that admits everybody, so the checks below stay about
    // what they were about — this block is the one that exercises the queue.
    const scopeDoor = await Door.open(scopeId, aliceAccount.cookie);
    sockets.push(scopeDoor.socket);

    const knocker = await TestSocket.connect();
    sockets.push(knocker);
    knocker.send({
      t: "hello",
      boardId: scopeId,
      user: { userId: "knocker", name: "Knocker" },
    });
    const knockPending = (await knocker.waitFor(
      "knock acknowledged",
      (message) => message.t === "join-pending",
    )) as Extract<ServerMessage, { t: "join-pending" }>;
    assert(
      knockPending.self.name === "Knocker",
      "the knock carries the name the guest would join under",
    );
    assert(
      knockPending.host === "Alice",
      `the waiting guest is told who has to answer (got ${knockPending.host})`,
    );

    const knockRequest = (await scopeDoor.socket.waitFor(
      "owner sees the knock",
      (message) => message.t === "join-request",
    )) as Extract<ServerMessage, { t: "join-request" }>;
    assert(
      knockRequest.request.name === "Knocker",
      "the owner is shown the name the guest wants to join with",
    );
    assert(
      knockRequest.request.socketId === knockPending.self.socketId,
      "the knock names the connection that is waiting",
    );

    // Waiting is not joining: nothing a guest at the door sends may reach the
    // room, so this stays out of the scene the checks below write to.
    knocker.send({ t: "elements", elements: [element("door-rect", 1, 1)] });
    await sleep(300);
    assert(
      !scopeDoor.socket.messages.some(
        (message) =>
          message.t === "elements" &&
          message.elements.some((entry) => entry.id === "door-rect"),
      ),
      "a guest still waiting at the door wrote to the board",
    );

    // Only the owner may answer. A signed-in account that does not own the
    // board is refused here rather than trusted, because the button is a client
    // convenience.
    const outsider = await TestSocket.connect({ cookie: bobAccount.cookie });
    sockets.push(outsider);
    outsider.send({
      t: "hello",
      boardId: scopeId,
      user: { userId: "bob", name: "Bob" },
    });
    await outsider.waitFor(
      "outsider welcome",
      (message) => message.t === "welcome",
    );
    outsider.send({ t: "approve", socketId: knockPending.self.socketId });
    const outsiderRefusal = await outsider.waitFor(
      "a non-owner cannot admit",
      (message) => message.t === "error" && message.code === "not-owner",
    );
    assert(
      outsiderRefusal.t === "error" && outsiderRefusal.code === "not-owner",
      "only the board's owner may admit a guest",
    );
    outsider.close();

    const knockerClosed = new Promise<number>((resolve) => {
      knocker.ws.addEventListener("close", (event) => {
        resolve((event as CloseEvent).code);
      });
    });
    scopeDoor.deny(knockPending.self.socketId);

    const knockRefusal = await knocker.waitFor(
      "guest refused at the door",
      (message) => message.t === "error",
    );
    assert(
      knockRefusal.t === "error" && knockRefusal.code === "join-denied",
      "a refused guest is told why",
    );
    const refuseCode = await Promise.race([
      knockerClosed,
      sleep(3_000).then(() => -1),
    ]);
    assert(
      refuseCode === 4403,
      `a refused guest closed with ${refuseCode}, expected 4403`,
    );
    assert(
      !scopeDoor.socket.messages.some(
        (message) =>
          message.t === "peer-joined" &&
          message.peer.userId === knockPending.self.userId,
      ),
      "a guest who was refused was seated anyway",
    );

    scopeDoor.admitAll();

    // A guest with no account can hold a live connection to it — and it joins as
    // whoever the *server* says, even when it asks to be the owner. The claimed id
    // is what used to decide eviction, so a guest that named itself the owner
    // survived the board being closed; this socket claims exactly that id and is
    // expected to be evicted anyway, below.
    const publicGuest = await TestSocket.connect();
    sockets.push(publicGuest);
    const publicGuestClosed = new Promise<number>((resolve) => {
      publicGuest.ws.addEventListener("close", (event) => {
        resolve((event as CloseEvent).code);
      });
    });
    publicGuest.send({
      t: "hello",
      boardId: scopeId,
      user: { userId: aliceAccount.user.id, name: "Scope Guest" },
    });
    const publicGuestWelcome = (await publicGuest.waitFor(
      "guest welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(
      publicGuestWelcome.self.guest === true,
      "a socket with no session is told it is a guest",
    );
    assert(
      publicGuestWelcome.self.userId !== aliceAccount.user.id,
      "a guest cannot claim an account id",
    );
    assert(
      publicGuestWelcome.self.userId.startsWith("guest:"),
      `a guest is given a server id (got ${publicGuestWelcome.self.userId})`,
    );

    const toPrivate = await fetch(`${BASE}/api/boards/${scopeId}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ visibility: "private" }),
    });
    assert(toPrivate.status === 200, `close board PATCH ${toPrivate.status}`);
    const privateBoard = (await toPrivate.json()) as { visibility: string };
    assert(
      privateBoard.visibility === "private",
      "the visibility change round-trips",
    );

    // The guest who was already inside must be evicted, not merely refused on
    // the next reconnect: a cached room would otherwise keep letting them write.
    const evictCode = await Promise.race([
      publicGuestClosed,
      sleep(3_000).then(() => -1),
    ]);
    assert(
      evictCode === 4403,
      `an evicted guest closed with ${evictCode}, expected 4403`,
    );

    const hiddenFromGuests = await fetch(`${BASE}/api/boards/${scopeId}`);
    assert(
      hiddenFromGuests.status === 404,
      `a private board is hidden from guests (${hiddenFromGuests.status})`,
    );
    const hiddenFromBob = await fetch(`${BASE}/api/boards/${scopeId}`, {
      headers: { cookie: bobAccount.cookie },
    });
    assert(
      hiddenFromBob.status === 404,
      `a private board is hidden from non-members (${hiddenFromBob.status})`,
    );
    const visibleToOwner = await fetch(`${BASE}/api/boards/${scopeId}`, {
      headers: { cookie: aliceAccount.cookie },
    });
    assert(
      visibleToOwner.status === 200,
      "the owner always sees their own board",
    );

    // Adding by email does one of two things: grants access when the address
    // already has an account, or sends a link when it does not. Both end up as a
    // row in `board_members`, which is the only access rule.
    const invited = await fetch(`${BASE}/api/boards/${scopeId}/members`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ email: "Bob@Smoke.test" }),
    });
    assert(invited.status === 201, `invite returned ${invited.status}`);
    const invitedResult = (await invited.json()) as {
      status: string;
      member?: { userId: string };
    };
    assert(
      invitedResult.status === "member",
      "an existing account joins at once",
    );
    assert(
      invitedResult.member?.userId === bobAccount.user.id,
      "the invitation resolves the email to the right account",
    );

    // An unknown address gets a link. With no mail provider configured the
    // response carries it, which is what keeps this testable — and lets the
    // owner pass it on by hand.
    const pendingInvite = await fetch(`${BASE}/api/boards/${scopeId}/members`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ email: "Newcomer@Smoke.test" }),
    });
    assert(
      pendingInvite.status === 201,
      `pending invite returned ${pendingInvite.status}`,
    );
    const pendingResult = (await pendingInvite.json()) as {
      status: string;
      email: string;
      url: string;
      delivered: boolean;
    };
    assert(
      pendingResult.status === "invited",
      `expected a pending invite, got ${pendingResult.status}`,
    );
    assert(
      pendingResult.email === "newcomer@smoke.test",
      `the address was not normalised: ${pendingResult.email}`,
    );
    assert(
      pendingResult.delivered === false,
      "no mail provider is configured in this run",
    );

    const inviteToken = pendingResult.url.split("/").pop()!;
    assert(inviteToken.length > 20, "the invite link carries a token");

    // The link resolves without a session; accepting does not.
    const inviteInfo = await fetch(`${BASE}/api/invites/${inviteToken}`);
    assert(
      inviteInfo.status === 200,
      `the invite lookup returned ${inviteInfo.status}`,
    );
    const inviteBody = (await inviteInfo.json()) as {
      email: string;
      boardTitle: string;
      forYou: boolean;
    };
    // The address is masked for anyone holding the link: a forwarded invitation
    // should not hand over the mailbox it was sent to.
    assert(
      inviteBody.email === "n***@smoke.test",
      `the invite masks the address it was sent to (got ${inviteBody.email})`,
    );
    assert(
      inviteBody.email !== "newcomer@smoke.test",
      "the invite does not publish the full address",
    );
    assert(
      inviteBody.forYou === false,
      "an anonymous lookup is not told it is for them",
    );
    assert(
      inviteBody.boardTitle === "Visibility board",
      "the invite names the board",
    );

    // ...and someone else's session is told the same, by the server, rather than
    // comparing a masked address on the page.
    const inviteAsOwner = await fetch(`${BASE}/api/invites/${inviteToken}`, {
      headers: { cookie: aliceAccount.cookie },
    });
    const inviteAsOwnerBody = (await inviteAsOwner.json()) as {
      forYou: boolean;
    };
    assert(
      inviteAsOwnerBody.forYou === false,
      "the lookup answers for the signed-in account, not for the token",
    );

    const acceptAnon = await fetch(`${BASE}/api/invites/${inviteToken}/accept`, {
      method: "POST",
    });
    assert(
      acceptAnon.status === 401,
      `an anonymous accept returned ${acceptAnon.status}`,
    );

    const acceptWrong = await fetch(
      `${BASE}/api/invites/${inviteToken}/accept`,
      { method: "POST", headers: { cookie: aliceAccount.cookie } },
    );
    assert(
      acceptWrong.status === 403,
      `accepting as the wrong account returned ${acceptWrong.status}`,
    );

    // The invitee signs in for the first time — which is the whole point of the
    // emailed link: it no longer requires an existing account.
    const newcomer = await signIn("newcomer@smoke.test", "Newcomer");

    const inviteAsInvitee = await fetch(`${BASE}/api/invites/${inviteToken}`, {
      headers: { cookie: newcomer.cookie },
    });
    const inviteAsInviteeBody = (await inviteAsInvitee.json()) as {
      forYou: boolean;
    };
    assert(
      inviteAsInviteeBody.forYou === true,
      "the invitee's own session is recognised",
    );
    const acceptRight = await fetch(
      `${BASE}/api/invites/${inviteToken}/accept`,
      { method: "POST", headers: { cookie: newcomer.cookie } },
    );
    assert(
      acceptRight.status === 200,
      `accepting returned ${acceptRight.status}`,
    );
    const acceptedBody = (await acceptRight.json()) as { boardId: string };
    assert(
      acceptedBody.boardId === scopeId,
      "accepting lands on the board it names",
    );

    const newcomerRead = await fetch(`${BASE}/api/boards/${scopeId}`, {
      headers: { cookie: newcomer.cookie },
    });
    assert(
      newcomerRead.status === 200,
      `an accepted invitee may open the board (${newcomerRead.status})`,
    );

    const usedInvite = await fetch(`${BASE}/api/invites/${inviteToken}`);
    assert(
      usedInvite.status === 404,
      `a used invite still resolved (${usedInvite.status})`,
    );

    // Revoking is the owner's way out of a link they regret sending.
    const ghostInvite = await fetch(`${BASE}/api/boards/${scopeId}/members`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ email: "ghost@smoke.test" }),
    });
    assert(
      ghostInvite.status === 201,
      `ghost invite returned ${ghostInvite.status}`,
    );
    const ghostToken = ((await ghostInvite.json()) as { url: string }).url
      .split("/")
      .pop()!;

    const pendingList = await fetch(`${BASE}/api/boards/${scopeId}/invites`, {
      headers: { cookie: aliceAccount.cookie },
    });
    assert(pendingList.status === 200, "the owner reads pending invitations");
    const pendingRows = (await pendingList.json()) as {
      id: string;
      email: string;
    }[];
    const ghostRow = pendingRows.find((row) => row.email === "ghost@smoke.test");
    assert(ghostRow, "the pending invitation is listed for the owner");

    const revoked = await fetch(
      `${BASE}/api/boards/${scopeId}/invites/${ghostRow.id}`,
      { method: "DELETE", headers: { cookie: aliceAccount.cookie } },
    );
    assert(revoked.status === 200, `revoking returned ${revoked.status}`);
    const afterRevoke = await fetch(`${BASE}/api/invites/${ghostToken}`);
    assert(
      afterRevoke.status === 404,
      `a revoked invite still resolved (${afterRevoke.status})`,
    );
    console.log(
      "• Invitations OK: emailed token, one use, owner-revocable",
    );

    const selfInvite = await fetch(`${BASE}/api/boards/${scopeId}/members`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ email: "alice@smoke.test" }),
    });
    assert(
      selfInvite.status === 400,
      `inviting the owner returned ${selfInvite.status}`,
    );

    // A member is not an owner: the list and the invitations stay the owner's.
    const memberInvite = await fetch(`${BASE}/api/boards/${scopeId}/members`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: bobAccount.cookie,
      },
      body: JSON.stringify({ email: "carol@smoke.test" }),
    });
    assert(
      memberInvite.status === 403,
      `a member inviting someone returned ${memberInvite.status}`,
    );

    const memberList = await fetch(`${BASE}/api/boards/${scopeId}/members`, {
      headers: { cookie: aliceAccount.cookie },
    });
    assert(memberList.status === 200, "the owner reads the member list");
    const memberRows = (await memberList.json()) as { userId: string }[];
    assert(
      memberRows.some((row) => row.userId === bobAccount.user.id),
      "the invited account is in the member list",
    );

    const membersAsMember = await fetch(
      `${BASE}/api/boards/${scopeId}/members`,
      { headers: { cookie: bobAccount.cookie } },
    );
    assert(
      membersAsMember.status === 403,
      `a member reading the list returned ${membersAsMember.status}`,
    );
    const visibleToMember = await fetch(`${BASE}/api/boards/${scopeId}`, {
      headers: { cookie: bobAccount.cookie },
    });
    assert(
      visibleToMember.status === 200,
      `an invited member may open the board (${visibleToMember.status})`,
    );

    // A brand-new guest socket is refused before it can touch the room.
    const refusedGuest = await TestSocket.connect();
    sockets.push(refusedGuest);
    const refusedClosed = new Promise<number>((resolve) => {
      refusedGuest.ws.addEventListener("close", (event) => {
        resolve((event as CloseEvent).code);
      });
    });
    refusedGuest.send({
      t: "hello",
      boardId: scopeId,
      user: { userId: "intruder", name: "Intruder" },
    });
    const refusal = await refusedGuest.waitFor(
      "guest refusal",
      (message) => message.t === "error",
    );
    assert(
      refusal.t === "error" && refusal.code === "not-found",
      "a guest hello on a private board answers not-found",
    );
    const refusedCode = await Promise.race([
      refusedClosed,
      sleep(3_000).then(() => -1),
    ]);
    assert(
      refusedCode === 4404,
      `a refused guest closed with ${refusedCode}, expected 4404`,
    );

    // The member's own session is enough to get past hello.
    const memberSocket = await TestSocket.connect({
      cookie: bobAccount.cookie,
    });
    sockets.push(memberSocket);
    memberSocket.send({
      t: "hello",
      boardId: scopeId,
      user: { userId: "spoofed", name: "Spoofed" },
    });
    const memberWelcome = (await memberSocket.waitFor(
      "member welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(
      memberWelcome.self.userId === bobAccount.user.id,
      "a member joins with their account id, not the claimed one",
    );
    memberSocket.close();

    // Removing the row is the only way out of a private board, so it has to
    // take effect immediately rather than at the next reconnect.
    const removedMember = await fetch(
      `${BASE}/api/boards/${scopeId}/members/${bobAccount.user.id}`,
      { method: "DELETE", headers: { cookie: aliceAccount.cookie } },
    );
    assert(
      removedMember.status === 200,
      `removing a member returned ${removedMember.status}`,
    );
    const afterRemoval = await fetch(`${BASE}/api/boards/${scopeId}`, {
      headers: { cookie: bobAccount.cookie },
    });
    assert(
      afterRemoval.status === 404,
      `a removed member still saw the board (${afterRemoval.status})`,
    );

    const listedWithVisibility = await fetch(`${BASE}/api/boards`, {
      headers: { cookie: aliceAccount.cookie },
    });
    const ownBoards = (await listedWithVisibility.json()) as {
      id: string;
      visibility: string;
    }[];
    assert(
      ownBoards.find((entry) => entry.id === scopeId)?.visibility === "private",
      "the gallery list reports visibility",
    );

    // Opening a board back up restores the original rule.
    const toPublic = await fetch(`${BASE}/api/boards/${scopeId}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ visibility: "public" }),
    });
    assert(toPublic.status === 200, `reopen board PATCH ${toPublic.status}`);
    const reopened = await fetch(`${BASE}/api/boards/${scopeId}`);
    assert(
      reopened.status === 200,
      "a board switched back to public is open again",
    );

    // A patch with neither field is a client bug, not an empty success.
    const emptyPatch = await fetch(`${BASE}/api/boards/${scopeId}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({}),
    });
    assert(emptyPatch.status === 400, `empty PATCH returned ${emptyPatch.status}`);
    console.log(
      "• Visibility OK: public by link, private by membership, eviction on close",
    );

    // --- Administration: kick and ban -------------------------------------
    // The board is public again, so this also proves a ban outranks the link.
    const kickedGuest = await TestSocket.connect();
    sockets.push(kickedGuest);
    const kickedGuestClosed = new Promise<number>((resolve) => {
      kickedGuest.ws.addEventListener("close", (event) => {
        resolve((event as CloseEvent).code);
      });
    });
    kickedGuest.send({
      t: "hello",
      boardId: scopeId,
      user: { userId: "kick-me", name: "Kick Me" },
    });
    const kickedGuestWelcome = (await kickedGuest.waitFor(
      "guest welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;

    // The owner kicks by the id the server gave that connection — which is what
    // the members panel shows — not by anything the guest claimed.
    const kicked = await fetch(`${BASE}/api/boards/${scopeId}/kick`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ userId: kickedGuestWelcome.self.userId }),
    });
    assert(kicked.status === 200, `kick returned ${kicked.status}`);

    const kickCode = await Promise.race([
      kickedGuestClosed,
      sleep(3_000).then(() => -1),
    ]);
    assert(
      kickCode === 4409,
      `a kicked guest closed with ${kickCode}, expected 4409`,
    );

    // A kick is a disconnect, not a revocation: a new connection may rejoin.
    const rejoinedGuest = await TestSocket.connect();
    sockets.push(rejoinedGuest);
    rejoinedGuest.send({
      t: "hello",
      boardId: scopeId,
      user: { userId: "kick-me", name: "Kick Me" },
    });
    const rejoinedWelcome = (await rejoinedGuest.waitFor(
      "kicked guest may rejoin",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(
      rejoinedWelcome.self.userId !== kickedGuestWelcome.self.userId,
      "a reconnecting guest is a new connection, not the one that was kicked",
    );

    const memberKick = await fetch(`${BASE}/api/boards/${scopeId}/kick`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: bobAccount.cookie,
      },
      body: JSON.stringify({ userId: rejoinedWelcome.self.userId }),
    });
    assert(
      memberKick.status === 403,
      `a non-owner kick returned ${memberKick.status}`,
    );

    const selfKick = await fetch(`${BASE}/api/boards/${scopeId}/kick`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ userId: aliceAccount.user.id }),
    });
    assert(selfKick.status === 400, `kicking yourself returned ${selfKick.status}`);

    const ownerBan = await fetch(`${BASE}/api/boards/${scopeId}/bans`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ userId: aliceAccount.user.id }),
    });
    assert(ownerBan.status === 400, `banning the owner returned ${ownerBan.status}`);

    // Re-invite bob so the ban has a membership row to remove.
    const reinvited = await fetch(`${BASE}/api/boards/${scopeId}/members`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ email: "bob@smoke.test" }),
    });
    assert(reinvited.status === 201, `re-invite returned ${reinvited.status}`);
    const beforeBan = await fetch(`${BASE}/api/boards/${scopeId}`, {
      headers: { cookie: bobAccount.cookie },
    });
    assert(beforeBan.status === 200, "the re-invited account is back in");

    const banned = await fetch(`${BASE}/api/boards/${scopeId}/bans`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ userId: bobAccount.user.id }),
    });
    assert(banned.status === 200, `ban returned ${banned.status}`);

    const afterBan = await fetch(`${BASE}/api/boards/${scopeId}`, {
      headers: { cookie: bobAccount.cookie },
    });
    assert(
      afterBan.status === 404,
      `a banned account still saw a public board (${afterBan.status})`,
    );

    // The ban is per account, not a lockdown of the board.
    const stillPublic = await fetch(`${BASE}/api/boards/${scopeId}`);
    assert(
      stillPublic.status === 200,
      "a ban leaves the board open to everyone else",
    );

    const membersAfterBan = await fetch(
      `${BASE}/api/boards/${scopeId}/members`,
      { headers: { cookie: aliceAccount.cookie } },
    );
    const rowsAfterBan = (await membersAfterBan.json()) as {
      userId: string;
      role: string;
    }[];
    assert(
      !rowsAfterBan.some((row) => row.userId === bobAccount.user.id),
      "a banned account leaves the member list",
    );
    assert(
      rowsAfterBan.some((row) => row.role === "owner"),
      "the member list includes the owner",
    );

    const blockers = await fetch(`${BASE}/api/boards/${scopeId}/bans`, {
      headers: { cookie: aliceAccount.cookie },
    });
    assert(blockers.status === 200, "the owner reads the blocked accounts");
    const blockedRows = (await blockers.json()) as { userId: string }[];
    assert(
      blockedRows.some((row) => row.userId === bobAccount.user.id),
      "the blocked account is listed",
    );

    const unblocked = await fetch(
      `${BASE}/api/boards/${scopeId}/bans/${bobAccount.user.id}`,
      { method: "DELETE", headers: { cookie: aliceAccount.cookie } },
    );
    assert(unblocked.status === 200, `unblock returned ${unblocked.status}`);

    // Lifting a block restores the link on a public board; it does not re-grant
    // a private one, where the owner has to invite them again.
    const afterUnban = await fetch(`${BASE}/api/boards/${scopeId}`, {
      headers: { cookie: bobAccount.cookie },
    });
    assert(
      afterUnban.status === 200,
      `a lifted block still hid the board (${afterUnban.status})`,
    );

    console.log(
      "• Administration OK: kick is temporary, ban survives the public link",
    );

    // --- WebSocket --------------------------------------------------------
    // These sockets are anonymous on purpose (two tabs must be two cursors), so
    // the board needs its owner present to answer their knocks. Its socket stays
    // in the room for the whole section and therefore counts as a peer below.
    const wsDoor = await Door.open(boardId, aliceAccount.cookie);
    sockets.push(wsDoor.socket);
    wsDoor.admitAll();

    const alice = await TestSocket.connect();
    sockets.push(alice);
    alice.send({
      t: "hello",
      boardId,
      user: { userId: "alice", name: "Alice" },
    });
    const welcomeA = (await alice.waitFor(
      "alice welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(welcomeA.board.title === "Renamed board", "Welcome carries the title");
    assert(
      typeof welcomeA.self.socketId === "string" &&
        welcomeA.self.socketId.length > 0,
      "Welcome identifies this connection, not just this user",
    );

    const bob = await TestSocket.connect();
    sockets.push(bob);
    bob.send({
      t: "hello",
      boardId,
      user: { userId: "bob", name: "Bob" },
    });
    const welcomeB = (await bob.waitFor(
      "bob welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;

    await alice.waitFor(
      "alice sees bob join",
      (message) =>
        message.t === "peer-joined" &&
        message.peer.userId === welcomeB.self.userId,
    );
    console.log("• Two peers joined");

    // A rename must reach the people already inside, not only the next join.
    const liveRename = await fetch(`${BASE}/api/boards/${boardId}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: aliceAccount.cookie,
      },
      body: JSON.stringify({ title: "Renamed live" }),
    });
    assert(liveRename.status === 200, "a live rename is accepted");
    const titleMessage = (await bob.waitFor(
      "bob receives the new title",
      (message) => message.t === "board-title",
    )) as Extract<ServerMessage, { t: "board-title" }>;
    assert(titleMessage.title === "Renamed live", "the new title is broadcast");

    // A connection that arrives after the rename is handed the room's title,
    // not the one the page happened to be rendered with.
    const late = await TestSocket.connect();
    sockets.push(late);
    late.send({
      t: "hello",
      boardId,
      user: { userId: "late", name: "Late" },
    });
    const lateWelcome = (await late.waitFor(
      "late welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(
      lateWelcome.board.title === "Renamed live",
      "welcome carries the live title",
    );

    // Leave the room exactly as the later assertions expect it: two peers.
    late.ws.close();
    await alice.waitFor(
      "alice sees the late joiner leave",
      (message) =>
        message.t === "peer-left" &&
        message.userId === lateWelcome.self.userId,
    );

    // Element accepted and relayed to the other peer.
    alice.send({ t: "elements", elements: [element("rect-1", 1, 100)] });
    const relayed = (await bob.waitFor(
      "bob receives element",
      (message) =>
        message.t === "elements" &&
        message.elements.some((entry) => entry.id === "rect-1"),
    )) as Extract<ServerMessage, { t: "elements" }>;
    assert(relayed.from === welcomeA.self.userId, "Relay attributes the sender");

    // Stale patch (same version, higher nonce) must lose, and the author is
    // told the authoritative version so their local copy converges.
    bob.send({ t: "elements", elements: [element("rect-1", 1, 200, { x: 999 })] });
    const correction = (await bob.waitFor(
      "bob receives correction",
      (message) =>
        message.t === "elements" &&
        message.from === "server" &&
        message.elements.some((entry) => entry.id === "rect-1"),
    )) as Extract<ServerMessage, { t: "elements" }>;
    assert(correction.elements[0]!.x === 0, "Rejected edits echo back a winner");
    // Newer patch must win and be relayed back to Alice.
    bob.send({ t: "elements", elements: [element("rect-1", 2, 50, { x: 42 })] });
    const conflict = (await alice.waitFor(
      "alice receives winning patch",
      (message) =>
        message.t === "elements" &&
        message.elements.some((entry) => entry.id === "rect-1"),
    )) as Extract<ServerMessage, { t: "elements" }>;
    assert(conflict.elements[0]!.x === 42, "Last write wins with the newest version");

    // Deletions travel as tombstones.
    bob.send({
      t: "elements",
      elements: [element("rect-1", 3, 10, { isDeleted: true })],
    });
    const tombstone = (await alice.waitFor(
      "alice receives tombstone",
      (message) =>
        message.t === "elements" &&
        message.elements.some((entry) => entry.id === "rect-1" && entry.isDeleted),
    )) as Extract<ServerMessage, { t: "elements" }>;
    assert(tombstone.elements[0]!.isDeleted === true, "Deletion is broadcast");

    // Presence.
    alice.send({
      t: "presence",
      pointer: { x: 12, y: 34 },
      button: "down",
      selectedElementIds: ["rect-1"],
    });
    const presence = (await bob.waitFor(
      "bob receives presence",
      (message) =>
        message.t === "presence" && message.userId === welcomeA.self.userId,
    )) as Extract<ServerMessage, { t: "presence" }>;
    assert(presence.pointer?.x === 12, "Pointer coordinates are relayed");
    assert(
      presence.socketId === welcomeA.self.socketId,
      "Presence is attributed to the connection that sent it",
    );

    // Files.
    const file: SceneFile = {
      id: "file-1",
      mimeType: "image/png",
      dataURL: "data:image/png;base64,iVBORw0KGgo=",
      created: Date.now(),
    };
    bob.send({ t: "files", files: [file] });
    const files = (await alice.waitFor(
      "alice receives file",
      (message) => message.t === "files" && message.files.length > 0,
    )) as Extract<ServerMessage, { t: "files" }>;
    assert(files.files[0]!.id === "file-1", "File bytes are relayed");

    // Protocol errors don't kill the socket.
    bob.ws.send("not json");
    await bob.waitFor(
      "protocol error",
      (message) => message.t === "error" && message.code === "bad-message",
    );

    // Late joiner gets the scene + files + presence from the room.
    const carol = await TestSocket.connect();
    sockets.push(carol);
    carol.send({
      t: "hello",
      boardId,
      user: { userId: "carol", name: "Carol" },
    });
    const welcomeC = (await carol.waitFor(
      "carol welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(
      welcomeC.elements.some((entry) => entry.id === "rect-1"),
      "Late joiner receives the scene",
    );
    assert(
      welcomeC.files.some((entry) => entry.id === "file-1"),
      "Late joiner receives image bytes",
    );
    assert(
      // Alice, Bob, Carol — and the owner's own socket, which is what lets the
      // three of them in.
      welcomeC.peers.length === 4,
      `Welcome lists every peer (got ${welcomeC.peers.length})`,
    );

    // Departure broadcast.
    bob.close();
    await alice.waitFor(
      "alice sees bob leave",
      (message) =>
        message.t === "peer-left" && message.userId === welcomeB.self.userId,
    );

    // Presence is per connection: two tabs are two cursors. Each anonymous tab
    // is given its own id by the server, so they are two people here — which is
    // exactly what the canvas needs them to be.
    const daveA = await TestSocket.connect();
    sockets.push(daveA);
    daveA.send({
      t: "hello",
      boardId,
      user: { userId: "dave", name: "Dave" },
    });
    const welcomeDaveA = (await daveA.waitFor(
      "dave tab A welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;

    const daveB = await TestSocket.connect();
    sockets.push(daveB);
    daveB.send({
      t: "hello",
      boardId,
      user: { userId: "dave", name: "Dave" },
    });
    const welcomeDaveB = (await daveB.waitFor(
      "dave tab B welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(
      welcomeDaveA.self.socketId !== welcomeDaveB.self.socketId,
      "Two connections of one browser are two sockets",
    );
    assert(
      welcomeDaveA.self.userId !== welcomeDaveB.self.userId,
      "Two anonymous tabs are given two ids, whatever they claimed",
    );
    assert(
      welcomeDaveB.presence[welcomeDaveA.self.socketId]?.userId ===
        welcomeDaveA.self.userId,
      "A tab sees the other tab of the same browser in the presence snapshot",
    );

    daveA.send({
      t: "presence",
      pointer: { x: 7, y: 9 },
      button: "up",
      selectedElementIds: [],
    });
    const sibling = (await daveB.waitFor(
      "tab B receives tab A cursor",
      (message) =>
        message.t === "presence" &&
        message.socketId === welcomeDaveA.self.socketId,
    )) as Extract<ServerMessage, { t: "presence" }>;
    assert(sibling.pointer?.x === 7, "Cursors cross between tabs of one user");

    // Closing one tab removes that cursor without evicting the person.
    daveA.close();
    await daveB.waitFor(
      "tab B sees tab A leave",
      (message) =>
        message.t === "peer-left" &&
        message.socketId === welcomeDaveA.self.socketId,
    );

    const eve = await TestSocket.connect();
    sockets.push(eve);
    eve.send({ t: "hello", boardId, user: { userId: "eve", name: "Eve" } });
    const welcomeE = (await eve.waitFor(
      "eve welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(
      welcomeE.peers.some(
        (entry) => entry.userId === welcomeDaveB.self.userId,
      ),
      "The tab still here is listed as a peer",
    );
    assert(
      !welcomeE.peers.some(
        (entry) => entry.userId === welcomeDaveA.self.userId,
      ),
      "The tab that closed is not still listed",
    );

    // Identity comes from the session, never from the wire: a signed-in socket
    // that claims to be someone else is the account behind the cookie.
    const impostor = await TestSocket.connect({ cookie: aliceAccount.cookie });
    sockets.push(impostor);
    impostor.send({
      t: "hello",
      boardId,
      user: { userId: "mallory", name: "Mallory" },
    });
    const welcomeImpostor = (await impostor.waitFor(
      "signed-in welcome",
      (message) => message.t === "welcome",
    )) as Extract<ServerMessage, { t: "welcome" }>;
    assert(
      welcomeImpostor.self.userId === aliceAccount.user.id,
      `signed-in socket kept the claimed id: ${welcomeImpostor.self.userId}`,
    );
    assert(
      welcomeImpostor.self.name === "Alice",
      `signed-in socket kept the claimed name: ${welcomeImpostor.self.name}`,
    );
    impostor.close();

    console.log("• Realtime protocol OK");

    // --- Persistence ------------------------------------------------------
    await sleep(2_000);
    const rows = await sql<{ elements: SceneElement[] }[]>`
      select elements from boards where id = ${boardId}
    `;
    assert(rows.length === 1, "Board row exists");
    assert(
      rows[0]!.elements.some((entry) => entry.id === "rect-1" && entry.isDeleted),
      "Snapshot was flushed to Postgres",
    );
    console.log("• Snapshot persisted");

    // --- Delete -----------------------------------------------------------
    const deleted = await fetch(`${BASE}/api/boards/${boardId}`, {
      method: "DELETE",
      headers: { cookie: aliceAccount.cookie },
    });
    assert(deleted.status === 200, "DELETE removes the board");
    const afterDelete = await fetch(`${BASE}/api/boards/${boardId}`);
    assert(afterDelete.status === 404, "Deleted board returns 404");
    boardId = null;
    console.log("• Delete OK");

    // --- Sign out ---------------------------------------------------------
    const signedOut = await fetch(`${BASE}/api/auth/sign-out`, {
      method: "POST",
      headers: { cookie: bobAccount.cookie },
    });
    assert(signedOut.status === 200, "sign-out succeeds");
    const afterSignOut = await fetch(`${BASE}/api/boards`, {
      headers: { cookie: bobAccount.cookie },
    });
    assert(
      afterSignOut.status === 401,
      `revoked session still listed boards: ${afterSignOut.status}`,
    );
    console.log("• Sign out revokes the session");

    // --- The account's own door -------------------------------------------
    const anonymousExport = await fetch(`${BASE}/api/account/export`);
    assert(
      anonymousExport.status === 401,
      `anonymous export returned ${anonymousExport.status}`,
    );

    const eveAccount = await signIn("eve@smoke.test", "Eve");
    const eveCreated = await fetch(`${BASE}/api/boards`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: eveAccount.cookie,
      },
      // No visibility: the deployment default is what this checks.
      body: JSON.stringify({ title: "Eve's board" }),
    });
    assert(eveCreated.status === 201, `eve board POST ${eveCreated.status}`);
    const eveBoard = (await eveCreated.json()) as {
      id: string;
      visibility: string;
    };
    assert(
      eveBoard.visibility === "private",
      `a board created without a visibility was ${eveBoard.visibility}`,
    );

    const exported = await fetch(`${BASE}/api/account/export`, {
      headers: { cookie: eveAccount.cookie },
    });
    assert(exported.status === 200, `export returned ${exported.status}`);
    assert(
      (exported.headers.get("content-disposition") ?? "").includes(
        "attachment",
      ),
      "the export is served as a file, not rendered",
    );
    const exportedBody = (await exported.json()) as {
      account: { email: string };
      boards: { id: string }[];
    };
    assert(
      exportedBody.account.email === "eve@smoke.test",
      "the export names the account that asked",
    );
    assert(
      exportedBody.boards.some((entry) => entry.id === eveBoard.id),
      "the export contains the account's own board",
    );

    const everywhere = await fetch(`${BASE}/api/account/sign-out-everywhere`, {
      method: "POST",
      headers: { cookie: eveAccount.cookie },
    });
    assert(
      everywhere.status === 200,
      `sign out everywhere returned ${everywhere.status}`,
    );
    const afterEverywhere = await fetch(`${BASE}/api/boards`, {
      headers: { cookie: eveAccount.cookie },
    });
    assert(
      afterEverywhere.status === 401,
      `a revoked session still listed boards: ${afterEverywhere.status}`,
    );

    // A fresh session, then the account itself.
    const eveAgain = await signIn("eve@smoke.test", "Eve");
    const removed = await fetch(`${BASE}/api/account`, {
      method: "DELETE",
      headers: { cookie: eveAgain.cookie },
    });
    assert(removed.status === 200, `account DELETE returned ${removed.status}`);
    const afterAccountDelete = await fetch(`${BASE}/api/account/export`, {
      headers: { cookie: eveAgain.cookie },
    });
    assert(
      afterAccountDelete.status === 401,
      `a deleted account still exported: ${afterAccountDelete.status}`,
    );
    const boardAfterDelete = await fetch(`${BASE}/api/boards/${eveBoard.id}`);
    assert(
      boardAfterDelete.status === 404,
      "deleting an account removes the boards it owned",
    );
    console.log("• Account export, sign out everywhere, delete OK");

    console.log("\n✓ All smoke checks passed");
  } finally {
    for (const socket of sockets) socket.close();

    // Put the developer's setting back, even after a failed run.
    if (settingsBefore) {
      await sql`
        update platform_settings
        set default_board_visibility = ${settingsBefore.default_board_visibility}
        where id = 'global'
      `.catch(() => {});
    }
    // Deleting the accounts cascades their sessions and boards, so a failed run
    // cannot leave smoke data (or a half-deleted board) behind.
    for (const email of [
      "alice@smoke.test",
      "bob@smoke.test",
      "newcomer@smoke.test",
      "eve@smoke.test",
    ]) {
      await sql`delete from users where email = ${email}`.catch(() => {});
    }
    await sql.end({ timeout: 3 });
    server.kill();
  }
}

await main();
