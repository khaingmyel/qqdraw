import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  accountExportUrl,
  ApiError,
  createClient,
  googleSignInUrl,
  request,
} from "./api";

/**
 * `fetch` is captured so a test can assert what was sent, and answered by a
 * per-test responder so it can return whatever status the case needs.
 */
type FetchCall = { url: string; init: RequestInit };

let calls: FetchCall[] = [];
let responder: (url: string, init: RequestInit) => Response;

const originalFetch = globalThis.fetch;

beforeEach(() => {
  calls = [];
  responder = () => new Response("{}", { status: 200 });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const requestInit = init ?? {};
    calls.push({ url, init: requestInit });
    return responder(url, requestInit);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("request", () => {
  test("parses a JSON body and sends the session cookie", async () => {
    responder = () => json({ ok: true });

    const out = await request<{ ok: boolean }>("http://api", "/x", {
      method: "POST",
      body: JSON.stringify({ a: 1 }),
    });

    expect(out).toEqual({ ok: true });
    expect(calls[0]?.url).toBe("http://api/x");
    expect(calls[0]?.init.credentials).toBe("include");
    expect((calls[0]?.init.headers as Headers).get("content-type")).toBe(
      "application/json",
    );
  });

  test("no body means no content-type is invented", async () => {
    responder = () => json({});
    await request("http://api", "/x");

    expect((calls[0]?.init.headers as Headers).get("content-type")).toBeNull();
  });

  test("default and per-call headers both survive", async () => {
    responder = () => json({});
    await request(
      "http://api",
      "/x",
      { headers: { authorization: "Bearer t" } },
      { cookie: "a=b" },
    );

    const headers = calls[0]?.init.headers as Headers;
    expect(headers.get("authorization")).toBe("Bearer t");
    expect(headers.get("cookie")).toBe("a=b");
  });

  test("204 is an empty result, not a parse error", async () => {
    responder = () => new Response(null, { status: 204 });
    await expect(request("http://api", "/x")).resolves.toBeUndefined();
  });

  test("an `error` body becomes the thrown message and status", async () => {
    responder = () => json({ error: "nope" }, 400);

    const error = await request("http://api", "/x").catch((caught) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe("nope");
    expect((error as ApiError).status).toBe(400);
  });

  test("a validation body reads field and message together", async () => {
    responder = () => json({ property: "/title", message: "Required" }, 422);

    const error = await request("http://api", "/x").catch((caught) => caught);
    expect((error as ApiError).message).toBe("title: Required");
  });

  test("a `summary` alone is the message", async () => {
    responder = () => json({ summary: "boom" }, 500);

    const error = await request("http://api", "/x").catch((caught) => caught);
    expect((error as ApiError).message).toBe("boom");
  });

  test("a non-JSON error body keeps the status-based message", async () => {
    responder = () => new Response("plain text", { status: 500 });

    const error = await request("http://api", "/x").catch((caught) => caught);
    expect((error as ApiError).message).toBe("Request failed with status 500");
  });
});

describe("createClient", () => {
  const api = createClient("http://api");

  test("a 404 on one board is 'not found', not an error", async () => {
    responder = () => json({}, 404);
    await expect(api.getBoard("b1")).resolves.toBeNull();
  });

  test("a server failure is still thrown", async () => {
    responder = () => json({}, 500);
    await expect(api.getBoard("b1")).rejects.toBeInstanceOf(ApiError);
  });

  test("a found board is returned", async () => {
    responder = () => json({ id: "b1", title: "One" });
    await expect(api.getBoard("b1")).resolves.toMatchObject({
      id: "b1",
      title: "One",
    });
  });

  test("a 404 invite is 'not found' too", async () => {
    responder = () => json({}, 404);
    await expect(api.getInvite("tok")).resolves.toBeNull();
  });
});

describe("createClient method wiring", () => {
  const api = createClient("http://api");

  /**
   * Each row asserts the one thing a thin client method owns: the path, the
   * verb, and — when there is one — the JSON body it sends.
   */
  const cases: Array<{
    name: string;
    run: () => Promise<unknown>;
    method: string;
    url: string;
    body?: unknown;
    noContent?: boolean;
  }> = [
    { name: "listBoards", run: () => api.listBoards(), method: "GET", url: "http://api/api/boards" },
    {
      name: "createBoard",
      run: () => api.createBoard("T", "public"),
      method: "POST",
      url: "http://api/api/boards",
      body: { title: "T", visibility: "public" },
    },
    {
      name: "updateBoard",
      run: () => api.updateBoard("b1", { title: "N" }),
      method: "PATCH",
      url: "http://api/api/boards/b1",
      body: { title: "N" },
    },
    {
      name: "deleteBoard",
      run: () => api.deleteBoard("b1"),
      method: "DELETE",
      url: "http://api/api/boards/b1",
      noContent: true,
    },
    {
      name: "recognize",
      run: () =>
        api.recognize("b1", { image: "data:,", mode: "geometry" } as never),
      method: "POST",
      url: "http://api/api/boards/b1/recognize",
    },
    {
      name: "listBoardMembers",
      run: () => api.listBoardMembers("b1"),
      method: "GET",
      url: "http://api/api/boards/b1/members",
    },
    {
      name: "inviteBoardMember",
      run: () => api.inviteBoardMember("b1", "a@b.co"),
      method: "POST",
      url: "http://api/api/boards/b1/members",
      body: { email: "a@b.co" },
    },
    {
      name: "acceptInvite",
      run: () => api.acceptInvite("tok"),
      method: "POST",
      url: "http://api/api/invites/tok/accept",
    },
    {
      name: "signOut",
      run: () => api.signOut(),
      method: "POST",
      url: "http://api/api/auth/sign-out",
    },
    {
      name: "kickBoardUser",
      run: () => api.kickBoardUser("b1", "u1"),
      method: "POST",
      url: "http://api/api/boards/b1/kick",
      body: { userId: "u1" },
    },
    {
      name: "adminMe",
      run: () => api.adminMe(),
      method: "GET",
      url: "http://api/api/admin/auth/me",
    },
  ];

  for (const entry of cases) {
    test(entry.name, async () => {
      responder = entry.noContent
        ? () => new Response(null, { status: 204 })
        : () => json({});

      await entry.run().catch(() => undefined);

      const call = calls[0];
      expect(call?.url).toBe(entry.url);
      expect(call?.init.method ?? "GET").toBe(entry.method);
      if (entry.body !== undefined) {
        expect(JSON.parse(String(call?.init.body))).toEqual(entry.body);
      }
    });
  }

  test("a found invite is returned", async () => {
    responder = () => json({ boardId: "b1", title: "One" });
    await expect(api.getInvite("tok")).resolves.toMatchObject({ boardId: "b1" });
  });
});

describe("URL builders", () => {
  test("the export URL points at the account export route", () => {
    expect(accountExportUrl("http://api")).toBe("http://api/api/account/export");
  });

  test("the Google entry point carries a relative `next`", () => {
    const url = new URL(googleSignInUrl("http://api", "/boards"));
    expect(url.origin + url.pathname).toBe("http://api/api/auth/google");
    expect(url.searchParams.get("next")).toBe("/boards");
  });

  test("with no `next` the entry point is bare", () => {
    expect(googleSignInUrl("http://api")).toBe("http://api/api/auth/google");
  });
});
