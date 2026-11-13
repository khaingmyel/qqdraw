import type {
  AccountUser,
  AddMemberResult,
  BoardBan,
  BoardListItem,
  BoardMember,
  BoardMeta,
  BoardVisibility,
  InviteInfo,
  MeResponse,
  PendingInvite,
} from "@qqdraw/shared";

/**
 * The API client.
 *
 * Two callers, two ways of being authenticated:
 *
 * - the browser sends the session cookie implicitly (`credentials: "include"`),
 *   which is what makes sign-in, sign-out and board writes work from a client
 *   component;
 * - Server Components and Actions run on the server, where there is no cookie
 *   jar — they forward the incoming request's `cookie` header instead. That is
 *   `serverApi()` in `server-api.ts`, which builds on `createClient` below.
 */

export const serverBase = process.env.API_URL ?? "http://localhost:3001";

/**
 * Browser code uses the public URL. `NEXT_PUBLIC_*` values are inlined at
 * build time — set them in the root `.env` (`.env.example`).
 */
export const publicApiBase =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function request<T>(
  base: string,
  path: string,
  init?: RequestInit,
  defaultHeaders?: HeadersInit,
): Promise<T> {
  const headers = new Headers(defaultHeaders);
  new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
  if (init?.body) headers.set("content-type", "application/json");

  const response = await fetch(`${base}${path}`, {
    ...init,
    headers,
    // Harmless on the server, required from the browser: without it the
    // session cookie is dropped on the localhost:3000 → :3001 hop.
    credentials: "include",
  });

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const body = (await response.json()) as {
        error?: string;
        property?: string;
        message?: string;
        summary?: string;
      };

      if (body?.error) {
        message = body.error;
      } else if (body?.message || body?.summary) {
        // Elysia validation errors look like { property: "/title", message: "…" }
        const field = body.property?.replace(/^\//, "");
        message = [field, body.message ?? body.summary]
          .filter(Boolean)
          .join(": ");
      }
    } catch {
      // Non-JSON error body; keep the status-based message.
    }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function createClient(base: string, defaultHeaders?: HeadersInit) {
  const call = <T>(path: string, init?: RequestInit): Promise<T> =>
    request<T>(base, path, init, defaultHeaders);

  return {
    async me(): Promise<MeResponse> {
      return call<MeResponse>("/api/auth/me");
    },

    async signInDev(input: { email: string; name?: string }): Promise<{
      user: AccountUser;
    }> {
      return call<{ user: AccountUser }>("/api/auth/dev", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },

    async signOut(): Promise<void> {
      await call<{ ok: true }>("/api/auth/sign-out", { method: "POST" });
    },

    async listBoards(): Promise<BoardListItem[]> {
      return call<BoardListItem[]>("/api/boards");
    },

    async getBoard(id: string): Promise<BoardMeta | null> {
      try {
        return await call<BoardMeta>(`/api/boards/${id}`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },

    async createBoard(
      title?: string,
      visibility?: BoardVisibility,
    ): Promise<BoardMeta> {
      return call<BoardMeta>("/api/boards", {
        method: "POST",
        body: JSON.stringify({ title, visibility }),
      });
    },

    async updateBoard(
      id: string,
      patch: { title?: string; visibility?: BoardVisibility },
    ): Promise<BoardMeta> {
      return call<BoardMeta>(`/api/boards/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },

    async deleteBoard(id: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}`, { method: "DELETE" });
    },

    async listBoardMembers(id: string): Promise<BoardMember[]> {
      return call<BoardMember[]>(`/api/boards/${id}/members`);
    },

    async inviteBoardMember(
      id: string,
      email: string,
    ): Promise<AddMemberResult> {
      return call<AddMemberResult>(`/api/boards/${id}/members`, {
        method: "POST",
        body: JSON.stringify({ email }),
      });
    },

    async listBoardInvites(id: string): Promise<PendingInvite[]> {
      return call<PendingInvite[]>(`/api/boards/${id}/invites`);
    },

    async revokeBoardInvite(id: string, inviteId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/invites/${inviteId}`, {
        method: "DELETE",
      });
    },

    async listBoardBans(id: string): Promise<BoardBan[]> {
      return call<BoardBan[]>(`/api/boards/${id}/bans`);
    },

    async unbanBoardUser(id: string, userId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/bans/${userId}`, {
        method: "DELETE",
      });
    },

    async getInvite(token: string): Promise<InviteInfo | null> {
      try {
        return await call<InviteInfo>(`/api/invites/${token}`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },

    async acceptInvite(token: string): Promise<{ boardId: string }> {
      return call<{ boardId: string }>(`/api/invites/${token}/accept`, {
        method: "POST",
      });
    },

    async removeBoardMember(id: string, userId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/members/${userId}`, {
        method: "DELETE",
      });
    },

    /** A disconnect, not a revocation: the membership stays. */
    async kickBoardUser(id: string, userId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/kick`, {
        method: "POST",
        body: JSON.stringify({ userId }),
      });
    },

    /** Revokes access and drops the membership row. */
    async banBoardUser(id: string, userId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/bans`, {
        method: "POST",
        body: JSON.stringify({ userId }),
      });
    },
  };
}

export const clientApi = createClient(publicApiBase);

/**
 * Where the browser goes to start Google sign-in.
 *
 * A top-level navigation, not a fetch: the API answers with a redirect to
 * Google, Google redirects back to the API, and the API finally sends the
 * browser to the gallery with a session cookie. Nothing about that flow can be
 * done from script, which is the point.
 */
export function googleSignInUrl(
  base: string = publicApiBase,
  next?: string,
): string {
  const url = new URL(`${base}/api/auth/google`);
  // The API stores this in the short-lived OAuth cookie and redirects back to it
  // after the exchange; it only accepts a relative path on this origin.
  if (next) url.searchParams.set("next", next);
  return url.toString();
}
